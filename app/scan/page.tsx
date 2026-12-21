"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Shell from "@/components/shell";
import { Button, ErrorNote, Field, Panel } from "@/components/ui";
import { api, ApiFailure } from "@/lib/client";

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

export default function Scan() {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [camera, setCamera] = useState<"off" | "on" | "unsupported">("off");
  const stream = useRef<MediaStream | null>(null);

  const lookup = async (raw: string) => {
    setErr(null);
    const lotNo = raw.trim().replace(/^SSLOT:/i, "");
    if (!lotNo) return;
    try {
      const rows = await api<{ id: number }[]>(`/lots?lot_no=${encodeURIComponent(lotNo)}`);
      if (!rows[0]) throw new ApiFailure(404, "not_found", `No lot ${lotNo}`);
      router.push(`/lots/${rows[0].id}`);
    } catch (e) {
      setErr(e);
    }
  };

  const start = async () => {
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    if (!BD || !navigator.mediaDevices) return setCamera("unsupported");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (video.current) {
        video.current.srcObject = stream.current;
        await video.current.play();
      }
      setCamera("on");
      const det = new BD({ formats: ["qr_code", "code_128"] });
      const tick = async () => {
        if (!stream.current || !video.current) return;
        const found = await det.detect(video.current).catch(() => []);
        if (found[0]) {
          stream.current.getTracks().forEach((t) => t.stop());
          stream.current = null;
          lookup(found[0].rawValue);
        } else requestAnimationFrame(tick);
      };
      tick();
    } catch {
      setCamera("unsupported");
    }
  };
  useEffect(() => () => stream.current?.getTracks().forEach((t) => t.stop()), []);

  return (
    <Shell title="Scan lot" kicker="Barcode / QR">
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Camera" subtitle="Point at a SupplySphere lot label (QR)">
          <div className="relative aspect-video overflow-hidden rounded bg-cab">
            <video ref={video} className={`h-full w-full object-cover ${camera === "on" ? "" : "hidden"}`} muted playsInline />
            {camera !== "on" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-stone-300">
                <div className="hazard h-1.5 w-24" />
                {camera === "unsupported" ? "This browser has no barcode detector or camera access. Type the lot number instead." : "Camera is off"}
                {camera === "off" && <Button onClick={start}>Start camera</Button>}
              </div>
            )}
            {camera === "on" && <div className="pointer-events-none absolute inset-8 rounded border-2 border-safety" />}
          </div>
        </Panel>
        <Panel title="Type or wedge-scan" subtitle="Handheld scanners type the code and press Enter">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); lookup(code); }}>
            <Field label="Lot number"><input className="field num text-lg" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="LOT-PU15-2404" /></Field>
            <ErrorNote error={err} />
            <Button type="submit">Open trace</Button>
          </form>
          <div className="mt-4 text-xs text-steel">Try <button className="underline" onClick={() => lookup("LOT-PU15-2402")}>LOT-PU15-2402</button> (a finished pump traced back to supplier coils and bearings).</div>
        </Panel>
      </div>
    </Shell>
  );
}
