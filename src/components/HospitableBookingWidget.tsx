import { useEffect, useRef } from "react";

type Props = {
  /** Widget code exactly as Hospitable gives it, or null when not set up yet. */
  widgetCode: string | null;
};

const PHONE_DISPLAY = "(510) 822-7060";
const PHONE_TEL = "tel:+15108227060";
const PHONE_SMS = "sms:+15108227060";

/**
 * Hospitable Direct booking widget for one unit page.
 *
 * Inserts Hospitable's widget code as-is. Script tags added through innerHTML
 * don't run, so each one is re-created so the browser executes it. Also adds
 * Hospitable's optional resize listener: the widget posts
 * `{ iframeHeight: <px> }` and the iframe is resized to fit.
 *
 * Hospitable's rules: one widget per page, container at least 320px wide and
 * 900px tall, HTTPS (production already is).
 */
export default function HospitableBookingWidget({ widgetCode }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !widgetCode) return;

    container.innerHTML = widgetCode;
    container.querySelectorAll("script").forEach((original) => {
      const script = document.createElement("script");
      Array.from(original.attributes).forEach((attr) => script.setAttribute(attr.name, attr.value));
      script.text = original.text;
      original.replaceWith(script);
    });

    const onMessage = (event: MessageEvent) => {
      let host = "";
      try {
        host = new URL(event.origin).hostname;
      } catch {
        return;
      }
      if (host !== "hospitable.com" && !host.endsWith(".hospitable.com")) return;
      const height = Number((event.data as { iframeHeight?: unknown } | null)?.iframeHeight);
      if (!Number.isFinite(height) || height <= 0) return;
      const iframe = container.querySelector("iframe");
      if (iframe) iframe.style.height = `${height}px`;
    };
    window.addEventListener("message", onMessage);

    return () => {
      window.removeEventListener("message", onMessage);
      container.innerHTML = "";
    };
  }, [widgetCode]);

  if (!widgetCode) {
    return (
      <div className="rounded-xl bg-sand-50 border border-sand-200 p-5 text-center">
        <p className="font-semibold text-ocean-600 mb-1">Book this unit with us directly</p>
        <p className="text-sm text-sand-500 mb-4">
          Online booking for this unit is being set up. Call or text and we&apos;ll check your dates and send a booking link.
        </p>
        <div className="flex flex-col gap-2">
          <a
            href={PHONE_TEL}
            className="w-full py-3 rounded-xl font-semibold bg-ocean-500 text-white hover:bg-ocean-600 transition-colors"
          >
            Call {PHONE_DISPLAY}
          </a>
          <a
            href={PHONE_SMS}
            className="w-full py-3 rounded-xl font-semibold border border-ocean-500 text-ocean-500 hover:bg-ocean-50 transition-colors"
          >
            Text us
          </a>
        </div>
      </div>
    );
  }

  return <div ref={containerRef} className="w-full" style={{ minWidth: 320, minHeight: 900 }} />;
}
