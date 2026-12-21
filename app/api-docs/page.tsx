import Script from "next/script";

export const metadata = { title: "SupplySphere API" };

export default function ApiDocs() {
  return (
    <div className="min-h-screen bg-white">
      <div className="hazard h-2" />
      <div className="mx-auto max-w-5xl px-4 py-4 text-sm">
        <span className="display text-xl font-bold">SupplySphere API</span> · <a className="underline" href="/openapi.json">openapi.json</a> · send a demo account id in the <code>x-demo-user</code> header (for example <code>u-meera</code>).
      </div>
      <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
      <div id="swagger" />
      <Script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js" strategy="afterInteractive" id="swagger-js" />
      <Script id="swagger-init" strategy="lazyOnload">{`
        (function boot(){ if(!window.SwaggerUIBundle){ return setTimeout(boot, 100); }
          window.SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger', deepLinking: true }); })();
      `}</Script>
    </div>
  );
}
