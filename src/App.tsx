import { useEffect } from 'react';
import { attachGlobalBridge } from './lib/mkvPlaybackEngine';

export default function App() {
  useEffect(() => {
    attachGlobalBridge();
    if (window.location.pathname === '/') {
      window.location.replace('/symphony-no-9.html');
    }
  }, []);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#050a0f] px-6 text-center text-slate-100">
      <h1 className="text-2xl font-black italic tracking-wide text-yellow-300 drop-shadow-[0_0_14px_rgba(250,204,21,0.35)]">
        NEXUS #1
      </h1>
      <p className="mt-2 text-xs text-cyan-200/80">
        Loading player with MKV, x265 (HEVC), and EAC3 5.1 support...
      </p>
      <a
        href="/symphony-no-9.html"
        className="mt-5 border border-cyan-400/60 bg-yellow-400 px-5 py-2.5 text-xs font-extrabold uppercase tracking-wider text-zinc-950 hover:bg-yellow-300"
      >
        Open NEXUS #1
      </a>
    </div>
  );
}
