import type { CSSProperties } from 'react';

/** Desenhos próprios em SVG: cor da peça, sombras em tinta translúcida e costuras claras. */
const shade = { fill: '#14213d', opacity: 0.16 } as const;
const deep = { fill: '#14213d', opacity: 0.32 } as const;
const stitch = { fill: 'none', stroke: '#fff', strokeWidth: 1.6, strokeDasharray: '4 3.5', opacity: 0.75, strokeLinecap: 'round' } as const;
const fold = { fill: 'none', stroke: '#14213d', strokeWidth: 2, opacity: 0.2, strokeLinecap: 'round' } as const;

const DRAWINGS: Record<string, (color: string) => React.ReactNode> = {
  tee: (c) => (
    <>
      <path fill={c} d="M74 34c10 12 42 12 52 0l32 13c5 2 8 6 10 11l12 31-25 11-8-14v82c0 4-3 6-7 6H60c-4 0-7-2-7-6V86l-8 14-25-11 12-31c2-5 5-9 10-11Z" />
      <path {...shade} d="M147 86v82c0 4-3 6-7 6h-22c14-20 20-52 20-92Z" />
      <path {...deep} d="M74 34c10 12 42 12 52 0l6 2.500c-12 17-52 17-64 0Z" />
      <path {...stitch} d="M55 164h90M24 84l24 10M176 84l-24 10" />
      <path d="M100 78v30m-13-22.5 26 15m0-15-26 15" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
      <path d="M66 154h28" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
    </>
  ),
  hoodie: (c) => (
    <>
      <path fill={c} d="M66 48 40 58c-5 2-8 6-9 11L18 158c0 4 2 6 5 6h17c3 0 5-2 6-5l8-45v54c0 4 3 7 7 7h78c4 0 7-3 7-7v-54l8 45c1 3 3 5 6 5h17c3 0 5-2 5-6l-13-89c-1-5-4-9-9-11l-26-10Z" />
      <path {...shade} d="M146 114v54c0 4-3 7-7 7h-24c16-18 24-44 25-80Z" />
      <path fill={c} d="M62 54c-4-44 80-44 76 0-8 26-68 26-76 0Z" />
      <path {...shade} d="M62 54c-4-44 80-44 76 0-8 26-68 26-76 0Z" />
      <path {...deep} d="M76 50c0-26 48-26 48 0-6 15-42 15-48 0Z" />
      <path d="M88 64v30M112 64v24" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
      <path fill="#fff" d="M89 104h24v22H89z" />
      <path fill="#d6404b" d="M89 104h5v22h-5z" />
      <path fill={c} d="M76 118h48l12 32H64Z" />
      <path {...shade} d="M76 118h48l12 32H64Z" />
      <path {...stitch} d="m78 121-10 26M122 121l10 26M56 166h88M23 156h20M157 156h20" />
    </>
  ),
  shirt: (c) => (
    <>
      <path fill="#fff" d="m72 38-30 13c-5 2-8 6-9 11l-15 72c-1 3 1 6 4 6l17 4c3 1 5-1 6-4l9-38v62c0 5 3 8 7 8h78c4 0 7-3 7-8v-62l9 38c1 3 3 5 6 4l17-4c3 0 5-3 4-6l-15-72c-1-5-4-9-9-11l-30-13Z" />
      <path d="M54 78h92M54 90h92M54 102h92M54 114h92M54 126h92M54 138h92M54 150h92M54 162h92M30 86l20 5M27 100l20 5M24 114l20 5M170 86l-20 5M173 100l-20 5M176 114l-20 5" stroke={c} strokeWidth="1.8" />
      <path d="M71 60v112" stroke="#d6404b" strokeWidth="2.5" />
      <path {...shade} opacity={0.09} d="M146 102v62c0 5-3 8-7 8h-26c18-20 26-56 27-100Z" />
      <path fill="#fff" d="M94 58h12v114H94z" />
      <path {...fold} d="M94 60v112M106 60v112" />
      <path fill={c} d="m72 38 28 20-17 20-19-32ZM128 38l-28 20 17 20 19-32Z" />
      <path {...deep} d="M72 38c16 8 40 8 56 0l-28 20Z" />
      <g fill="#14213d"><circle cx="100" cy="82" r="2.5" /><circle cx="100" cy="104" r="2.5" /><circle cx="100" cy="126" r="2.5" /><circle cx="100" cy="148" r="2.5" /></g>
    </>
  ),
  tote: (c) => (
    <>
      <path d="M72 92c0-78 56-78 56 0" fill="none" stroke="#14213d" strokeWidth="8" opacity="0.55" />
      <path fill="#27477a" d="m60 50 20-5 10 42-20 5Z" /><path fill="#fff" d="m63 58 13-3 1 4-13 3Z" />
      <path fill="#fff" d="M91 44h20v44H91z" /><path fill="#d6404b" d="M91 52h20v5H91z" />
      <path fill="#2f7d62" d="m116 54 17 4-8 36-17-4Z" />
      <path fill={c} d="M42 80h116l9 88c0 4-2 6-6 6H39c-4 0-6-2-6-6Z" />
      <path {...shade} d="m158 80 9 88c0 4-2 6-6 6h-34c14-26 18-58 17-94ZM34.5 154h131l1.5 14c0 4-2 6-6 6H39c-4 0-6-2-6-6Z" />
      <path d="M72 81v30M128 81v30" fill="none" stroke="#14213d" strokeWidth="8" opacity="0.55" />
      <path {...stitch} d="M45 88h110M37 152h126" />
      <path d="M86 126h28M86 135h28M86 144h17" stroke="#14213d" strokeWidth="2.5" strokeLinecap="round" />
    </>
  ),
  cap: (c) => (
    <>
      <path fill={c} d="M40 118c0-92 118-92 118 0Z" />
      <path {...shade} d="M158 118c0-40-22-63-50-68 18 16 24 40 22 68Z" />
      <path {...fold} d="M99 49c-22 14-32 40-32 66M99 49c22 14 32 40 32 66" />
      <path fill={c} d="M40 112c36-12 82-12 118 0 14 5 26 14 32 25 1 3-1 5-4 4-52-15-120-15-172 0-3 1-5-1-4-4 5-11 16-20 30-25Z" />
      <path {...deep} opacity={0.24} d="M40 112c36-12 82-12 118 0 14 5 26 14 32 25 1 3-1 5-4 4-52-15-120-15-172 0-3 1-5-1-4-4 5-11 16-20 30-25Z" />
      <path {...stitch} d="M30 126c44-13 96-13 140 0" />
      <circle cx="99" cy="49" r="5" fill={c} /><circle cx="99" cy="49" r="5" {...deep} />
      <path d="M89 68c-9 10-9 22 0 32M109 68c9 10 9 22 0 32" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
    </>
  ),
  socks: (c) => (
    <>
      <g>
        <path fill={c} d="M114 40h40v68c0 6-2 11-6 15l-27 31c-16 18-46 2-34-20l27-31Z" />
        <path {...deep} d="M114 40h40v68c0 6-2 11-6 15l-27 31c-16 18-46 2-34-20l27-31Z" opacity={0.22} />
        <path fill="#fff" d="M114 48h40v5h-40zM114 58h40v5h-40z" />
        <path d="M133 82a7 7 0 1 1 6 10.500c0 9-4 13-10 16 4-6 5-10 4-16Z" fill="#fff" />
      </g>
      <g>
        <path fill={c} d="M60 28h40v68c0 6-2 11-6 15l-27 31c-16 18-46 2-34-20l27-31Z" />
        <path {...shade} d="M100 28v68c0 6-2 11-6 15l-27 31c-5 5-11 8-17 8 26-20 38-46 38-122Z" />
        <path {...shade} d="M33 122c-12 22 18 38 34 20l4-5c-10 0-26-8-29-24Z" />
        <path fill="#fff" d="M60 36h40v5H60zM60 46h40v5H60z" />
        <circle cx="80" cy="78" r="8" fill="#fff" />
      </g>
    </>
  ),
};

export function Illustration({ kind, color }: { kind: string; color: string }) {
  return (
    <svg viewBox="0 0 200 200" fill="none" aria-hidden="true" className="illustration" style={{ '--piece': color } as CSSProperties}>
      {DRAWINGS[kind]?.(color)}
    </svg>
  );
}
