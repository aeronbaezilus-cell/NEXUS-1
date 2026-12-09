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
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090b] px-6 text-center text-zinc-100">
      <h1 className="text-lg font-semibold tracking-tight">NEXUS #1</h1>
      <p className="mt-2 text-xs text-zinc-400">
        Loading player with MKV, x265 (HEVC), and EAC3 5.1 support...
      </p>
      <a
        href="/symphony-no-9.html"
        className="mt-5 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-500"
      >
        Open NEXUS #1
      </a>
    </div>
  );
}
