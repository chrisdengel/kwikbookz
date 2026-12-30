"use client";

import * as React from "react";
import Link from "next/link";
import { X, Construction } from "lucide-react";
import { Modal } from "./ui/primitives";

// Bumped from "kwikbookz:dev-banner-dismissed" so people who dismissed the old
// one-line banner see the new message once.
const STORAGE_KEY = "kwikbookz:dev-banner-dismissed-v2";

// Change this in one place if the contact address changes.
const CONTACT_EMAIL = "laketownindustrial@gmail.com";

export function DevDisclaimerBanner() {
  const [dismissed, setDismissed] = React.useState(true); // default hidden until we've checked storage, to avoid a flash
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    try {
      setDismissed(localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      setDismissed(false); // if localStorage is unavailable, just show it every time rather than crash
    }
  }, []);

  function dismiss() {
    setDismissed(true);
    setOpen(false);
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // best effort — if storage isn't available, it'll just show again next visit
    }
  }

  if (dismissed) return null;

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800">
        <div className="flex items-start gap-1.5 sm:items-center">
          <Construction size={13} className="mt-0.5 shrink-0 sm:mt-0" />
          <span>
            <strong>KwikBookz is under active development.</strong> Your data stays in your browser and your own
            GitHub, never on our servers.{" "}
            <button onClick={() => setOpen(true)} className="font-medium underline hover:text-amber-950">
              Learn more
            </button>
          </span>
        </div>
        <button onClick={dismiss} className="shrink-0 rounded p-0.5 text-amber-600 hover:bg-amber-100 hover:text-amber-900" aria-label="Dismiss">
          <X size={14} />
        </button>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Website under active development">
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            This website is actively being developed and improved, so you may occasionally run into bugs or
            changes as new features are added.
          </p>
          <p>
            <strong>Your data is yours.</strong> It lives in your browser, and you can sync it to your own
            private GitHub Gist. It never sits on our servers, so no one else can lose it, sell it, or shut it
            off.
          </p>
          <p>
            The tradeoff is that you&apos;re in charge of it: if you clear your browser data without syncing or
            backing up, it&apos;s gone. Set up Gist sync in{" "}
            <Link href="/settings" onClick={() => setOpen(false)} className="underline">Settings</Link>, and use{" "}
            <strong>Backup Now</strong> to download a copy of anything important. You can download your data at
            any time.
          </p>
          <p>
            If you&apos;re using the site, I&apos;d love to hear from you. Bug reports, feature ideas and
            feedback are all welcome.
          </p>
          <p>
            Contact Chris:{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>
          </p>
          <p className="text-xs text-slate-400">
            We count anonymous page visits to see whether anyone is using the site. We never see your
            bookkeeping data.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button onClick={dismiss} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700">
              Got it, don&apos;t show again
            </button>
            <button onClick={() => setOpen(false)} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">
              Close
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
