import {
  TERMS_INTRO_PARAGRAPHS,
  TERMS_SECTIONS,
} from '../shared/termsContent';

export function TermsDocumentView() {
  return (
    <div className="space-y-6 text-xs leading-relaxed text-slate-300">
      <div className="rounded-lg border border-indigo-500/25 bg-[#060914] p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-display font-bold text-white">PROJECT MARKET — TERMS &amp; CONDITIONS</span>
          <span className="font-mono text-[11px] text-indigo-300">Custom PDFs. Made to order.</span>
        </div>
        {TERMS_INTRO_PARAGRAPHS.map((p, idx) => (
          <p key={idx} className={idx === 2 ? 'font-medium text-amber-200' : 'text-slate-300'}>
            {p}
          </p>
        ))}
      </div>

      {TERMS_SECTIONS.map((sec) => (
        <section key={sec.id} className="space-y-2.5 border-b border-slate-800/80 pb-5 last:border-b-0">
          <h3 className="font-display text-sm font-semibold text-white">{sec.title}</h3>

          {sec.paragraphs?.map((p, i) => (
            <p key={`p-${i}`}>{p}</p>
          ))}

          {sec.bullets && (
            <ul className="list-disc pl-5 space-y-1 text-slate-300">
              {sec.bullets.map((b, i) => (
                <li key={`b-${i}`}>{b}</li>
              ))}
            </ul>
          )}

          {sec.numbered && (
            <ol className="list-decimal pl-5 space-y-1 text-slate-300">
              {sec.numbered.map((n, i) => (
                <li key={`n-${i}`}>{n}</li>
              ))}
            </ol>
          )}

          {sec.subsections?.map((sub) => (
            <div key={sub.id} className="mt-3 rounded-lg border border-slate-800/80 bg-[#060914]/70 p-3.5 space-y-2">
              <h4 className="text-xs font-semibold text-indigo-200">{sub.title}</h4>
              {sub.paragraphs?.map((p, i) => (
                <p key={`sp-${i}`}>{p}</p>
              ))}
              {sub.bullets && (
                <ul className="list-disc pl-5 space-y-1 text-slate-300">
                  {sub.bullets.map((b, i) => (
                    <li key={`sb-${i}`}>{b}</li>
                  ))}
                </ul>
              )}
              {sub.numbered && (
                <ol className="list-decimal pl-5 space-y-1 text-slate-300">
                  {sub.numbered.map((n, i) => (
                    <li key={`sn-${i}`}>{n}</li>
                  ))}
                </ol>
              )}
            </div>
          ))}

          {sec.closingParagraphs?.map((p, i) => (
            <p key={`cp-${i}`} className="text-slate-300">
              {p}
            </p>
          ))}
        </section>
      ))}

      <div className="pt-2 text-center">
        <div className="font-display text-sm font-bold text-white">PROJECT MARKET</div>
        <div className="text-[11px] italic text-indigo-300">Custom PDFs. Made to order.</div>
      </div>
    </div>
  );
}
