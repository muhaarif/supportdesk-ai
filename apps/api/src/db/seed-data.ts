/**
 * Demo content for the seed script: two companies with their own staff, customers,
 * help articles and ticket topics. Ticket topics deliberately overlap the articles so
 * knowledge-base search and AI reply drafts have something to find.
 */

export interface DemoArticle {
  title: string;
  body: string;
  status: 'published' | 'draft';
}

export interface DemoTopic {
  title: string;
  description: string;
  category: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  /** What an agent says first. */
  agentReply: string;
  /** Question an agent asks when the ticket waits on the customer. */
  question: string;
  /** Customer follow-up. */
  customerReply: string;
  /** Agent's resolution message. */
  resolution: string;
  internalNote?: string;
}

export interface DemoCompany {
  name: string;
  slug: string;
  domain: string;
  admin: string;
  agents: string[];
  customers: string[];
  ticketCount: number;
  articles: DemoArticle[];
  topics: DemoTopic[];
}

export const DEMO_PASSWORD = 'Demo-pass-2026!';

export const COMPANIES: DemoCompany[] = [
  {
    name: 'Acme Cloud',
    slug: 'acme',
    domain: 'acme.example',
    admin: 'Ada Admin',
    agents: ['Agnes Moreno', 'Ravi Patel', 'Sofia Lindqvist'],
    customers: ['Carl Jensen', 'Maya Chen', 'Tom Okafor', 'Lena Fischer', 'Diego Ramos', 'Priya Nair'],
    ticketCount: 42,
    articles: [
      {
        title: 'Resetting your password',
        status: 'published',
        body:
          'If you forgot your password, open the sign-in page and choose "Forgot password". Enter the email address on your account and we send a reset link within five minutes.\n\n' +
          'If the reset email never arrives, check your spam or junk folder and make sure the address on your account is correct. Company email filters sometimes hold messages from no-reply addresses; ask your IT team to allow mail from acme.example.\n\n' +
          'Reset links expire after 60 minutes. If yours has expired, request a new one. For security, our support team can never see or set your password.',
      },
      {
        title: 'Setting up two-factor authentication',
        status: 'published',
        body:
          'Two-factor authentication (2FA) adds a one-time code from an authenticator app to your sign-in. Go to Settings > Security > Two-factor authentication and scan the QR code with Google Authenticator, 1Password or Authy.\n\n' +
          'Save the ten backup codes somewhere safe. If you lose your phone, sign in with a backup code and set up 2FA again. If you have no backup codes, an admin of your workspace can reset 2FA for you from the Users page.',
      },
      {
        title: 'Fixing a failed card payment',
        status: 'published',
        body:
          'If your card payment is declined at checkout or on renewal, first check that the card has not expired and that the billing address matches the one your bank holds.\n\n' +
          'Many banks require 3-D Secure for online payments. Make sure it is enabled and approve the payment in your banking app when asked. A declined payment is never charged; you can retry at any time from Settings > Billing.\n\n' +
          'If the payment keeps failing, try another card or ask us to switch you to invoice billing (available on annual plans).',
      },
      {
        title: 'Understanding your invoice',
        status: 'published',
        body:
          'Invoices are issued on the first day of each billing period and emailed to your billing contact. You can download every past invoice as a PDF from Settings > Billing > Invoices.\n\n' +
          'Each invoice lists your plan, the number of seats and any prorated charges for seats added mid-period. If an invoice shows a duplicate charge or the wrong amount, reply to your ticket with the invoice number (for example INV-2031) and we will correct it.',
      },
      {
        title: 'Exporting your data to CSV',
        status: 'published',
        body:
          'Admins can export projects, tasks and users to CSV from Settings > Data > Export. Large exports run in the background; you get an email with a download link when the file is ready, usually within ten minutes.\n\n' +
          'Download links are valid for 24 hours. Exports use UTF-8 encoding; if accented characters look wrong in Excel, import the file with Data > From Text/CSV and choose UTF-8.',
      },
      {
        title: 'API rate limits',
        status: 'published',
        body:
          'The Acme Cloud API allows 600 requests per minute per API key. When you exceed it, the API responds with HTTP 429 and a Retry-After header telling you how many seconds to wait.\n\n' +
          'Use exponential backoff when retrying, and batch writes with the bulk endpoints where possible. Enterprise plans can request a higher limit.',
      },
      {
        title: 'Inviting teammates to your workspace',
        status: 'published',
        body:
          'Admins can invite teammates from Settings > Users > Invite. Each invitation email contains a link that is valid for seven days. If an invitation expired, resend it from the same page.\n\n' +
          'New members take a paid seat as soon as they accept. You can remove members at any time; the seat is credited on your next invoice.',
      },
      {
        title: 'Cancelling your subscription',
        status: 'draft',
        body:
          'Draft: explain the cancellation flow, data retention (30 days) and how to export data first. Waiting for legal review of the refund wording.',
      },
    ],
    topics: [
      {
        title: 'Password reset email never arrives',
        description: 'I clicked "Forgot password" three times but the reset email never shows up. I need to get into my account today.',
        category: 'account',
        priority: 'high',
        agentReply: 'Sorry for the trouble! Could you check your spam folder? Company filters sometimes hold our no-reply emails.',
        question: 'Which email address are you entering on the reset page?',
        customerReply: 'Found it in quarantine, our IT team released it. Thanks!',
        resolution: 'Glad you are back in. I have asked our email team to look at why your filter flagged us.',
        internalNote: 'Their mail gateway is quarantining no-reply@acme.example. Seen this with 2 other customers this month.',
      },
      {
        title: 'Card payment declined on renewal',
        description: 'Our annual renewal failed with "card declined". The card is valid and has enough funds. Will we lose access?',
        category: 'billing',
        priority: 'urgent',
        agentReply: 'You will not lose access while we sort this out. Declined payments are never charged.',
        question: 'Could you try again and approve the 3-D Secure prompt in your banking app?',
        customerReply: 'The 3-D Secure prompt was the issue, it went through now.',
        resolution: 'Payment confirmed and your renewal is active. Thanks for your patience!',
        internalNote: 'Gateway logs show 3DS challenge timed out twice.',
      },
      {
        title: 'Invoice shows a duplicate charge',
        description: 'Our March invoice INV-2031 lists the Business plan twice. We should only pay once.',
        category: 'billing',
        priority: 'high',
        agentReply: 'Thanks for flagging this. I am checking the invoice with our billing team.',
        question: 'Did you add or remove seats during March?',
        customerReply: 'We added two seats mid-month, but nothing else.',
        resolution: 'The second line was a prorated charge for the two new seats shown with the wrong label. We have reissued the invoice with clearer wording.',
      },
      {
        title: 'CSV export download link expired',
        description: 'I exported our tasks to CSV last week but the download link in the email no longer works.',
        category: 'data',
        priority: 'low',
        agentReply: 'Export links are valid for 24 hours. You can start a new export from Settings > Data > Export.',
        question: 'Did the new export finish for you?',
        customerReply: 'Yes, got the new file. Accents look odd in Excel though.',
        resolution: 'Import the file with Data > From Text/CSV and choose UTF-8, and the accents will display correctly.',
      },
      {
        title: 'Getting HTTP 429 from the API',
        description: 'Our nightly sync started failing with 429 Too Many Requests errors from your API.',
        category: 'api',
        priority: 'medium',
        agentReply: 'A 429 means the integration exceeded 600 requests per minute. The Retry-After header says how long to wait.',
        question: 'Roughly how many requests does the sync send per minute?',
        customerReply: 'Around 900 at peak. We will add backoff.',
        resolution: 'With exponential backoff and the bulk endpoint your sync should stay under the limit. Let us know if you need a higher limit.',
        internalNote: 'Customer is on Business plan; a limit raise needs an Enterprise upgrade.',
      },
      {
        title: 'Lost phone, cannot sign in with 2FA',
        description: 'I lost my phone with the authenticator app and I cannot sign in anymore.',
        category: 'account',
        priority: 'urgent',
        agentReply: 'You can sign in with one of the backup codes you saved when setting up 2FA.',
        question: 'Do you still have your backup codes, or should we ask your workspace admin to reset 2FA?',
        customerReply: 'No backup codes. Our admin reset it and I am in now.',
        resolution: 'Great. Please set up 2FA again and store the new backup codes safely.',
      },
      {
        title: 'Invitation link expired for new teammate',
        description: 'Our new hire says the invitation link to the workspace does not work anymore.',
        category: 'account',
        priority: 'low',
        agentReply: 'Invitations are valid for seven days. You can resend it from Settings > Users > Invite.',
        question: 'Could you resend the invitation and let me know if it works?',
        customerReply: 'Resent it and she joined. Thanks.',
        resolution: 'Happy to help. Closing this one.',
      },
      {
        title: 'Dashboard is very slow to load',
        description: 'Since yesterday the main dashboard takes over 20 seconds to load for our whole team.',
        category: 'performance',
        priority: 'high',
        agentReply: 'Thanks for reporting this. We are investigating slow dashboard loads in the EU region.',
        question: 'Is it slow for every project or only the large ones?',
        customerReply: 'Mostly the project with 10k tasks.',
        resolution: 'We deployed a fix for large projects this morning. Load times should be back to normal.',
        internalNote: 'Linked to incident INC-88: missing index on task_activity.',
      },
      {
        title: 'Request: dark mode',
        description: 'Several people on our team would love a dark theme for the web app.',
        category: 'feature request',
        priority: 'low',
        agentReply: 'Thanks for the suggestion! I have added your vote to our dark mode request.',
        question: 'Would you be interested in joining the beta when it is ready?',
        customerReply: 'Yes please!',
        resolution: 'You are on the beta list. We will email you when it opens.',
      },
    ],
  },
  {
    name: 'Globex Retail',
    slug: 'globex',
    domain: 'globex.example',
    admin: 'Gil Admin',
    agents: ['Hana Suzuki', 'Marco Rossi'],
    customers: ['Olivia Brown', 'Noah Wilson', 'Emma Davis', 'Liam Martin'],
    ticketCount: 16,
    articles: [
      {
        title: 'Shipping times',
        status: 'published',
        body:
          'Orders placed before 2 pm ship the same working day. Standard delivery takes 2 to 4 working days within the EU and 5 to 10 working days elsewhere.\n\n' +
          'Express delivery arrives the next working day within the EU when ordered before 2 pm. Customs fees for orders outside the EU are paid by the recipient on delivery.',
      },
      {
        title: 'Returns and refunds',
        status: 'published',
        body:
          'You can return unused items within 30 days of delivery. Start a return from My orders > Return item and print the prepaid label.\n\n' +
          'Refunds go back to the original payment method within 5 working days after we receive the parcel. Sale items can be exchanged but not refunded.',
      },
      {
        title: 'Tracking your order',
        status: 'published',
        body:
          'When your order ships we email a tracking number. You can also find it in My orders. Tracking usually updates within 24 hours of shipping.\n\n' +
          'If tracking has not moved for five working days, contact us and we will open an investigation with the carrier.',
      },
      {
        title: 'Changing your delivery address',
        status: 'published',
        body:
          'You can change the delivery address until the order ships: open My orders, choose the order and select Edit address. Once shipped, the address can only be changed through the carrier\'s website using your tracking number.',
      },
    ],
    topics: [
      {
        title: 'Parcel tracking has not updated in a week',
        description: 'My order shipped eight days ago and the tracking still says "label created".',
        category: 'delivery',
        priority: 'high',
        agentReply: 'Sorry about the delay. I have opened an investigation with the carrier.',
        question: 'Could you confirm the delivery address on the order is correct?',
        customerReply: 'Yes, the address is correct.',
        resolution: 'The carrier found the parcel and it is out for delivery today.',
        internalNote: 'Carrier depot in Lyon had a scanner outage.',
      },
      {
        title: 'Refund not received after return',
        description: 'I returned a jacket two weeks ago but have not received my refund.',
        category: 'returns',
        priority: 'medium',
        agentReply: 'Refunds are issued within 5 working days after the parcel arrives. Let me check where your return is.',
        question: 'Do you have the tracking number from the return label?',
        customerReply: 'It is RT-55210.',
        resolution: 'Your return arrived yesterday and the refund has been issued. It should show on your card within a few days.',
      },
      {
        title: 'Wrong size delivered',
        description: 'I ordered size M but received size L.',
        category: 'returns',
        priority: 'medium',
        agentReply: 'Apologies for the mix-up! We will send the right size right away.',
        question: 'Could you start a return for the L from My orders so we can send you a free label?',
        customerReply: 'Done, return started.',
        resolution: 'The size M has shipped with express delivery at no cost.',
      },
      {
        title: 'Need to change delivery address',
        description: 'I moved last week. Can I still change the delivery address for my order?',
        category: 'delivery',
        priority: 'high',
        agentReply: 'If the order has not shipped yet you can edit the address under My orders.',
        question: 'Has the order shipped already?',
        customerReply: 'It says shipped.',
        resolution: 'Since it shipped, please update the address on the carrier website with your tracking number.',
      },
    ],
  },
];
