import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Thanks – Sniff Test',
  description: 'Your Sniff Test purchase is on its way.',
};

// Razorpay sends buyers here after paying for a scan pack. The credits arrive through the webhook.
export default function ThanksPage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-20 text-center">
      <p className="font-hand text-3xl text-good">payment received ✓</p>
      <h1 className="font-display mt-2 text-5xl font-semibold">Thank you!</h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">
        Your scans will show up in the Sniff Test side panel within a minute. You can close this tab and carry on sniffing.
      </p>
      <Link href="/" className="font-hand mt-8 text-xl text-muted hover:text-ink">
        ← back to sniff test
      </Link>
    </main>
  );
}
