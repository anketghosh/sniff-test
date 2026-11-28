import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy – Sniff Test',
  description: 'What the Sniff Test website and Chrome extension do with your data.',
};

const sections: { title: string; body: string[] }[] = [
  {
    title: 'The Chrome extension',
    body: [
      'Account: you sign in with Google through Supabase, our authentication and database provider. We receive your email address and a user id, and use them only for your account, your scan allowance and your purchases.',
      'Scans: the extension reads the Google Maps reviews on the tab where you click its button, and only that tab. When you start a scan, those public reviews (names, star ratings, text, relative dates, reviewer review counts) and the place’s name and link are sent to our server, which analyses them and returns the report. We keep a short log of each scan (place name and link, number of reviews, score, date) to count your allowance and prevent abuse. We do not store the review text, and we never see the rest of your browsing.',
      'Payments are handled by Razorpay on its own pages. We receive your plan, payment status and subscription id, never your card or bank details.',
      'Stored on your device: your sign-in session and scan settings, in Chrome’s local extension storage. There are no ads, no analytics and no tracking, and we don’t sell or share your data.',
      'Permissions: activeTab and scripting let it read the tab you clicked it on; sidePanel shows the report; storage keeps your settings and session; identity runs the Google sign-in.',
      'Deleting your account: contact us as below (please don’t post personal details publicly) and we’ll delete your account and scan log.',
    ],
  },
  {
    title: 'The website',
    body: [
      'Pasted or uploaded reviews are analysed in your browser and never uploaded.',
      'When you check a Google Maps link, the link (and your Apify key, if you added one) is sent to our server, which asks Apify to collect the reviews and returns the report. Results are kept in server memory for up to 6 hours so a repeat check is instant, then discarded. Your Apify key stays in your browser’s local storage and is never logged or stored on the server.',
      'The site is hosted on Vercel, which keeps standard request logs.',
    ],
  },
  {
    title: 'Contact',
    body: ['Questions, concerns or account deletion: open an issue at github.com/anketghosh/sniff-test.'],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-14">
      <Link href="/" className="font-hand text-xl text-muted hover:text-ink">
        ← back to sniff test
      </Link>
      <h1 className="font-display mt-4 text-5xl font-semibold">Privacy</h1>
      <p className="mt-3 text-muted">Short version: we only see what you choose to scan, plus your email for your account. Last updated 29 November 2026.</p>
      {sections.map((s) => (
        <section key={s.title} className="mt-10">
          <h2 className="font-display text-2xl font-medium">{s.title}</h2>
          {s.body.map((p) => (
            <p key={p.slice(0, 24)} className="mt-3 leading-relaxed">
              {p}
            </p>
          ))}
        </section>
      ))}
    </main>
  );
}
