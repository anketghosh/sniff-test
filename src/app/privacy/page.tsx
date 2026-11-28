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
      'The extension reads the Google Maps reviews on the tab where you click its button, and only that tab. It analyses them inside your browser and shows the report in Chrome’s side panel.',
      'It sends nothing anywhere: no reviews, no browsing history, no account details. There is no server, no analytics and no tracking. The only thing it stores is your scan settings (how many reviews to read, newest first, marks on or off), kept in Chrome’s local extension storage on your device.',
      'Permissions: activeTab and scripting let it read the tab you clicked it on; sidePanel shows the report; storage keeps your settings.',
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
    body: ['Questions or concerns: open an issue at github.com/anketghosh/sniff-test.'],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-14">
      <Link href="/" className="font-hand text-xl text-muted hover:text-ink">
        ← back to sniff test
      </Link>
      <h1 className="font-display mt-4 text-5xl font-semibold">Privacy</h1>
      <p className="mt-3 text-muted">Short version: your reviews stay on your device. Last updated 28 November 2026.</p>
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
