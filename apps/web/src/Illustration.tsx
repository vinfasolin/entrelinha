const ink = '#14213d';
const line = { stroke: ink, strokeWidth: 3, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
const thin = { ...line, strokeWidth: 2, fill: 'none' } as const;

/** Desenhos próprios em SVG: sem fotos de terceiros nem requisições extras. */
export function Illustration({ kind, color }: { kind: string; color: string }) {
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" className="illustration">
      {kind === 'tee' && (
        <>
          <path {...line} fill={color} d="M72 38 36 58l14 34 14-6v78h72V86l14 6 14-34-36-20c-8 14-48 14-56 0Z" />
          <path {...thin} stroke="#fff" strokeWidth="5" d="M100 88v24m-10-18 20 12m0-12-20 12" />
          <path {...thin} stroke="#fff" d="M74 152h34" />
        </>
      )}
      {kind === 'hoodie' && (
        <>
          <path {...line} fill={color} d="M70 44 38 62 26 148h22l8-46v66h88v-66l8 46h22l-12-86-32-18Z" />
          <path {...line} fill={color} d="M70 46c0-32 60-32 60 0-6 22-54 22-60 0Z" />
          <path {...line} fill="#eef2f7" d="M82 46c2-18 34-18 36 0-6 10-30 10-36 0Z" />
          <path {...line} fill={color} d="M78 150l8-30h28l8 30Z" />
          <path {...line} fill="#fff" d="M91 120v-14h18v14" />
          <path {...thin} stroke="#fff" d="M92 62v20m16-20v16" />
        </>
      )}
      {kind === 'shirt' && (
        <>
          <path {...line} fill="#fff" d="M74 36 40 54 28 128l20 4 10-42v78h84V90l10 42 20-4-12-74-34-18Z" />
          <path {...thin} stroke={color} d="M60 88h80M60 102h80M60 116h80M60 130h80M60 144h80M60 156h80" />
          <path {...thin} stroke="#d6404b" strokeWidth="3" d="M76 72v94" />
          <path {...line} fill="#fff" d="m74 36 26 20 26-20-8 34-18-14-18 14Z" />
          <path {...thin} d="M100 58v110" />
        </>
      )}
      {kind === 'tote' && (
        <>
          <path {...line} fill="none" strokeWidth="7" d="M74 82c0-66 52-66 52 0" />
          <path {...line} fill="#fff" d="M68 80V60l14-4v24m4 0V52h16v28m4 0V62h18v18" />
          <path {...line} fill={color} d="M46 78h108l8 92H38Z" />
          <path {...thin} d="M41 150h118M72 104h56m-56 12h38" />
        </>
      )}
      {kind === 'cap' && (
        <>
          <path {...line} fill={color} d="M44 122c0-80 112-80 112 0Z" />
          <path {...line} fill={color} d="M44 122c30-14 82-14 112 0l24 16c-40-10-120-10-160 0Z" />
          <path {...thin} stroke="#fff" strokeWidth="5" d="M90 82c-8 8-8 18 0 26m20-26c8 8 8 18 0 26" />
          <circle cx="100" cy="60" r="4" fill={ink} />
        </>
      )}
      {kind === 'socks' && (
        <>
          <path {...line} fill={color} d="M50 34h34v70l-30 38c-14 16-40 2-30-18l26-28Z" />
          <path {...line} fill={color} d="M124 48h34v70l-30 38c-14 16-40 2-30-18l26-28Z" />
          <path {...thin} d="M50 48h34m40 14h34" />
          <circle cx="67" cy="78" r="6" fill="#fff" />
          <path d="M141 86a6 6 0 1 1 5 9c0 8-4 12-9 14 3-5 4-9 3-14Z" fill="#fff" />
        </>
      )}
    </svg>
  );
}
