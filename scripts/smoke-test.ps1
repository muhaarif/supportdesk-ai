# Smoke test against the running stack with the demo data loaded:
#   docker compose run --rm migrate node dist/db/seed.js --reset
#   powershell -ExecutionPolicy Bypass -File scripts/smoke-test.ps1
# Exercises every role through the public API (via nginx on :8080) and prints PASS/FAIL per check.

param([string]$Base = 'http://localhost:8080/api/v1')

$ErrorActionPreference = 'Stop'
$Password = 'Demo-pass-2026!'   # demo-only password from apps/api/src/db/seed-data.ts
$script:Passed = 0
$script:Failed = 0

function Check([string]$Name, [scriptblock]$Test) {
  try {
    $result = & $Test
    if ($result -eq $false) { throw 'condition was false' }
    Write-Host "PASS  $Name" -ForegroundColor Green
    $script:Passed++
  } catch {
    Write-Host "FAIL  $Name -> $($_.Exception.Message)" -ForegroundColor Red
    $script:Failed++
  }
}

function Api([string]$Method, [string]$Path, $Token, $Body) {
  $args = @{ Uri = "$Base$Path"; Method = $Method; UseBasicParsing = $true; ContentType = 'application/json' }
  if ($Token) { $args.Headers = @{ Authorization = "Bearer $Token" } }
  if ($null -ne $Body) { $args.Body = ($Body | ConvertTo-Json -Depth 5) }
  try {
    $r = Invoke-WebRequest @args
    $content = if ($r.Content) { $r.Content | ConvertFrom-Json } else { $null }
    return [pscustomobject]@{ Status = [int]$r.StatusCode; Body = $content }
  } catch [System.Net.WebException] {
    return [pscustomobject]@{ Status = [int]$_.Exception.Response.StatusCode; Body = $null }
  }
}

function Login([string]$Slug, [string]$Email) {
  $r = Api POST '/auth/login' $null @{ tenantSlug = $Slug; email = $Email; password = $Password }
  if ($r.Status -ne 200) { throw "login $Email failed ($($r.Status))" }
  return $r.Body
}

function WaitJob($Token, $Result) {
  if ($Result.Body.status -eq 'done') { return $Result.Body.output }
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    $j = Api GET "/ai/jobs/$([uri]::EscapeDataString($Result.Body.jobId))" $Token
    if ($j.Body.state -eq 'completed') { return $j.Body.output }
    if ($j.Body.state -eq 'failed') { throw 'AI job failed' }
  }
  throw 'AI job timed out'
}

Write-Host "Smoke test against $Base`n"

Check 'API, database and Redis are healthy' { (Api GET '/health').Body.status -eq 'ok' }
Check 'Web app sends security headers (CSP, frame denial, nosniff)' {
  $h = (Invoke-WebRequest ($Base -replace '/api/v1$', '/') -UseBasicParsing).Headers
  $h['Content-Security-Policy'] -match "default-src 'self'" -and $h['X-Frame-Options'] -eq 'DENY' -and $h['X-Content-Type-Options'] -eq 'nosniff'
}

$acmeAdmin = Login 'acme' 'admin@acme.example'
$agnes     = Login 'acme' 'agnes@acme.example'
$carl      = Login 'acme' 'carl@acme.example'
$maya      = Login 'acme' 'maya@acme.example'
$gilAdmin  = Login 'globex' 'admin@globex.example'
Check 'Every demo role can log in' { $acmeAdmin.user.role -eq 'admin' -and $agnes.user.role -eq 'agent' -and $carl.user.role -eq 'customer' }
Check 'Wrong company + right email is rejected' { (Api POST '/auth/login' $null @{ tenantSlug = 'globex'; email = 'admin@acme.example'; password = $Password }).Status -eq 401 }

# --- Tickets and isolation ---
$acmeAll = (Api GET '/tickets?pageSize=100' $acmeAdmin.accessToken).Body
$globexAll = (Api GET '/tickets?pageSize=100' $gilAdmin.accessToken).Body
Check "Acme admin sees all 42 Acme tickets (got $($acmeAll.total))" { $acmeAll.total -eq 42 }
Check "Globex admin sees only its 16 tickets (got $($globexAll.total))" { $globexAll.total -eq 16 }
Check 'Ticket numbers restart per company (both start at TCK-1)' {
  ($acmeAll.items | Where-Object number -eq 1) -and ($globexAll.items | Where-Object number -eq 1)
}

$carlList = (Api GET '/tickets?pageSize=100' $carl.accessToken).Body
Check "Customer Carl sees only his own tickets ($($carlList.total))" {
  $carlList.total -gt 0 -and -not ($carlList.items | Where-Object { $_.createdBy.id -ne $carl.user.id })
}
$someoneElses = $acmeAll.items | Where-Object { $_.createdBy.id -ne $carl.user.id } | Select-Object -First 1
Check "Carl gets 404 on another customer's ticket" { (Api GET "/tickets/$($someoneElses.id)" $carl.accessToken).Status -eq 404 }
Check "Globex admin gets 404 on an Acme ticket" { (Api GET "/tickets/$($someoneElses.id)" $gilAdmin.accessToken).Status -eq 404 }

$carlTicket = $carlList.items | Select-Object -First 1
$carlDetail = (Api GET "/tickets/$($carlTicket.id)" $carl.accessToken).Body
$staffDetail = (Api GET "/tickets/$($carlTicket.id)" $agnes.accessToken).Body
Check 'Customers never see internal notes or history' {
  -not ($carlDetail.comments | Where-Object isInternal) -and $carlDetail.events.Count -eq 0 -and $staffDetail.events.Count -gt 0
}

$mine = (Api GET '/tickets?assignee=me&pageSize=100' $agnes.accessToken).Body
Check "Agent filter 'assigned to me' works ($($mine.total) for Agnes)" {
  $mine.total -gt 0 -and -not ($mine.items | Where-Object { $_.assignee.id -ne $agnes.user.id })
}
$invoice = (Api GET '/tickets?q=invoice' $acmeAdmin.accessToken).Body
Check "Full-text search 'invoice' finds the invoice tickets ($($invoice.total))" {
  $invoice.total -gt 0 -and -not ($invoice.items | Where-Object { $_.title -notmatch 'invoice' })
}
$urgentOpen = (Api GET '/tickets?priority=urgent&status=open,in_progress,waiting_on_customer' $acmeAdmin.accessToken).Body
Check "Combined filters work (urgent + unresolved: $($urgentOpen.total))" {
  -not ($urgentOpen.items | Where-Object { $_.priority -ne 'urgent' -or $_.status -in 'resolved','closed' })
}

# --- Knowledge base ---
$hits = (Api POST '/kb/search' $carl.accessToken @{ query = 'the password reset email never arrives'; limit = 3 }).Body
Check "KB search ranks 'Resetting your password' first (got '$($hits[0].title)')" { $hits[0].title -eq 'Resetting your password' }
$refund = (Api POST '/kb/search' $gilAdmin.accessToken @{ query = 'when do I get my refund'; limit = 3 }).Body
Check "Globex search finds 'Returns and refunds' (got '$($refund[0].title)')" { $refund[0].title -eq 'Returns and refunds' }
$cross = (Api POST '/kb/search' $acmeAdmin.accessToken @{ query = 'shipping times customs delivery'; limit = 10; minScore = 0 }).Body
Check 'Acme search never returns Globex articles' { -not ($cross | Where-Object { $_.title -in 'Shipping times','Returns and refunds','Tracking your order' }) }
$carlKb = (Api GET '/kb/articles' $carl.accessToken).Body
Check "Customers don't see draft articles ($($carlKb.total) visible)" { $carlKb.total -eq 7 -and -not ($carlKb.items | Where-Object status -ne 'published') }

# --- AI assistant ---
$card = $acmeAll.items | Where-Object { $_.title -eq 'Card payment declined on renewal' } | Select-Object -First 1
$summary = WaitJob $agnes.accessToken (Api POST "/tickets/$($card.id)/ai/summary" $agnes.accessToken @{})
Check "AI summary has $($summary.bullets.Count) bullets" { $summary.bullets.Count -ge 3 }
$reply = WaitJob $agnes.accessToken (Api POST "/tickets/$($card.id)/ai/suggest-reply" $agnes.accessToken @{})
Check "AI reply cites '$($reply.sources[0].title)'" { $reply.sources[0].title -eq 'Fixing a failed card payment' }
Check 'AI reply leaks no internal note' { $reply.content -notmatch 'Gateway logs' }
Check 'Second summary request is served from cache' { (Api POST "/tickets/$($card.id)/ai/summary" $agnes.accessToken @{}).Status -eq 200 }
Check 'Customers cannot use the AI assistant' { (Api POST "/tickets/$($card.id)/ai/summary" $carl.accessToken @{}).Status -eq 403 }

# --- Dashboard ---
$dash = (Api GET '/dashboard/stats?refresh=true' $acmeAdmin.accessToken).Body
$unresolved = (Api GET '/tickets?status=open,in_progress,waiting_on_customer' $acmeAdmin.accessToken).Body.total
Check "Dashboard 'unresolved' ($($dash.kpis.open)) matches the ticket list ($unresolved)" { $dash.kpis.open -eq $unresolved }
Check "Dashboard status counts add up to all tickets ($(($dash.byStatus | Measure-Object count -Sum).Sum))" { ($dash.byStatus | Measure-Object count -Sum).Sum -eq 42 }
Check 'Dashboard has 30 days of history and timing KPIs' { $dash.perDay.Count -eq 30 -and $dash.kpis.avgFirstResponseHours -gt 0 -and $dash.kpis.avgResolutionHours -gt 0 }
Check "Dashboard workload lists all 4 staff ($($dash.agents.Count))" { $dash.agents.Count -eq 4 }
$agentDash = (Api GET '/dashboard/stats?refresh=true' $agnes.accessToken).Body
Check "Agent dashboard is scoped to own queue ($($agentDash.kpis.total) tickets)" { $agentDash.scope -eq 'mine' -and $agentDash.kpis.total -lt 42 }
Check 'Customers cannot see the dashboard' { (Api GET '/dashboard/stats' $carl.accessToken).Status -eq 403 }

Write-Host "`n$script:Passed passed, $script:Failed failed"
if ($script:Failed -gt 0) { exit 1 }
