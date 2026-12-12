import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const sourceHtmlPath = path.join(rootDir, 'public/assets/aistudio/kurodeck-v3_dfbf96dc.html');
const outputHtmlPath = path.join(rootDir, 'public/symphony-no-9.html');
const engineEntryPath = path.join(rootDir, 'src/lib/mkvPlaybackEngine.ts');

async function main() {
  const result = await build({
    entryPoints: [engineEntryPath],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    write: false,
  });

  const engineJs = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
  let html = fs.readFileSync(sourceHtmlPath, 'utf8');

  // 1. Inject build-time backend URL bootstrap + compiled MKV / hub bundle before </head>
  const headCloseIdx = html.indexOf('</head>');
  if (headCloseIdx === -1) {
    throw new Error('Could not find </head> in source HTML');
  }
  const serverCandidates = [];
  for (const rawUrl of [
    process.env.NEXUS_SERVER_URL,
    process.env.SHARED_APP_URL,
    process.env.APP_URL,
  ]) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (!serverCandidates.includes(parsed.origin)) serverCandidates.push(parsed.origin);
        if (parsed.origin.startsWith('https://ais-dev-')) {
          const pre = parsed.origin.replace('https://ais-dev-', 'https://ais-pre-');
          if (!serverCandidates.includes(pre)) serverCandidates.push(pre);
        }
      }
    } catch {
      // ignore invalid URL
    }
  }
  const orderedCandidates = [
    ...serverCandidates.filter((u) => !u.includes('://ais-dev-')),
    ...serverCandidates.filter((u) => u.includes('://ais-dev-')),
  ];
  const bootstrapTag =
    orderedCandidates.length > 0
      ? `<script id="__nexus-server-bootstrap__">(function(){try{window.__NEXUS_SERVER_CANDIDATES__=${JSON.stringify(
          orderedCandidates,
        )};if(!window.__NEXUS_SERVER_URL__){window.__NEXUS_SERVER_URL__=${JSON.stringify(
          orderedCandidates[0],
        )};}}catch(e){}})();</script>`
      : '';
  const manifestLink = html.includes('manifest.webmanifest')
    ? ''
    : '<link rel="manifest" href="./manifest.webmanifest" />';
  const navInsetStyle =
    '<style id="__nexus-nav-inset-fix__">' +
    '.nexus-bottom-nav{height:auto!important;min-height:calc(4.75rem + env(safe-area-inset-bottom,0px));padding-top:6px;padding-bottom:calc(18px + env(safe-area-inset-bottom,0px))}' +
    '.nexus-above-nav{bottom:calc(5.25rem + env(safe-area-inset-bottom,0px))!important}' +
    '</style>';
  html =
    html.slice(0, headCloseIdx) +
    `${manifestLink}${bootstrapTag}${navInsetStyle}<script>${engineJs}</script>` +
    html.slice(headCloseIdx);

  // 2. Patch oS() to load bundled local ./ffmpeg (worker.js with WORKERFS loopback Range reader) ahead of server/CDN
  const oSOrig =
    'async function oS(){let e=`${typeof window<`u`?window.location.origin:``}/ffmpeg`;try{let t=new Y9;return await t.load({classWorkerURL:`${e}/worker.js`,coreURL:`${e}/ffmpeg-core.js`,wasmURL:`${e}/ffmpeg-core.wasm`}),t}catch(e){let t=`https://cdn.jsdelivr.net/npm`,n=async(e,t)=>{let n=await fetch(e);if(!n.ok)throw Error(`Failed to fetch ${e}`);return URL.createObjectURL(new Blob([await n.arrayBuffer()],{type:t}))};try{let e=new Y9;return await e.load({classWorkerURL:await n(`${t}/@ffmpeg/ffmpeg@0.12.15/dist/umd/814.ffmpeg.js`,`text/javascript`),coreURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js`,`text/javascript`),wasmURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm`,`application/wasm`)}),e}catch{throw e}}}';
  const oSPatch =
    'async function oS(){let __local=``;try{__local=new URL(`./ffmpeg`,window.location.href).href.replace(/\\/$/,``)}catch{}let __origin=typeof window<`u`&&window.location.origin&&window.location.origin!==`null`&&!window.location.protocol.startsWith(`file`)?`${window.location.origin}/ffmpeg`:``,__srv=typeof window<`u`&&window.__NEXUS_SERVER_URL__?`${String(window.__NEXUS_SERVER_URL__).replace(/\\/$/,``)}/ffmpeg`:``,__bases=[__local,__origin,__srv].filter((v,i,a)=>v&&a.indexOf(v)===i);for(let __b of __bases)try{let t=new Y9;return await t.load({classWorkerURL:`${__b}/worker.js`,coreURL:`${__b}/ffmpeg-core.js`,wasmURL:`${__b}/ffmpeg-core.wasm`}),t}catch{}let t=`https://cdn.jsdelivr.net/npm`,n=async(e,t)=>{let n=await fetch(e);if(!n.ok)throw Error(`Failed to fetch ${e}`);return URL.createObjectURL(new Blob([await n.arrayBuffer()],{type:t}))};let e=new Y9;return await e.load({classWorkerURL:await n(`${t}/@ffmpeg/ffmpeg@0.12.15/dist/umd/814.ffmpeg.js`,`text/javascript`),coreURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js`,`text/javascript`),wasmURL:await n(`${t}/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm`,`application/wasm`)}),e}';
  if (!html.includes(oSOrig)) throw new Error('Missing oS hook point');
  html = html.replace(oSOrig, oSPatch);

  // 2b. Patch dS(e) to detect MKV / x265 / EAC3 / AC3 / DTS / TrueHD files
  // Let browsers that support Matroska try HW video + instant EAC3 WebAudio first;
  // browsers without Matroska support go straight to our server/segmented MSE engine.
  const dSOrig = 'function dS(e){let t=$7(e.name);return uS.has(t)}';
  const dSPatch =
    'function dS(e){let __b=window.__KURODECK_VIDEO_BRIDGE__;if(__b&&__b.isMkvOrComplexVideo&&__b.isMkvOrComplexVideo(e)){if(__b.canBrowserPlayMkvNatively&&__b.canBrowserPlayMkvNatively(e))return!1;return!0}let t=$7(e.name);return uS.has(t)}';
  if (!html.includes(dSOrig)) throw new Error('Missing dS hook point');
  html = html.replace(dSOrig, dSPatch);

  // 3. Patch wS(e, t) to route through __KURODECK_VIDEO_BRIDGE__.decodeOrStreamVideo first
  const wSOrig = 'async function wS(e,t){var n;';
  const wSPatch =
    'async function wS(e,t){let __kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.decodeOrStreamVideo){let __kr=await __kb.decodeOrStreamVideo(e,t,{getFile:m9,getFFmpeg:sS,workerFs:X9.WORKERFS,saveSubtitles:b7,getSubtitles:y7});if(__kr)return __kr}var n;';
  if (!html.includes(wSOrig)) throw new Error('Missing wS hook point');
  html = html.replace(wSOrig, wSPatch);

  // 4. Patch Kt(e, t) to support streamUrl, MSE attachVideo, cleanup, auto-extracted subtitles, and no-audio info
  const ktOrig =
    'let r=await wS(e,{forceTranscode:t==null?void 0:t.forceTranscode,signal:n.signal,onProgress:e=>{n.signal.aborted||Ve(e)}});if(n.signal.aborted)return;let i=URL.createObjectURL(r.blob);rt.current&&URL.revokeObjectURL(rt.current),rt.current=i,';
  const ktPatch =
    'let r=await wS(e,{forceTranscode:t==null?void 0:t.forceTranscode,signal:n.signal,onProgress:e=>{n.signal.aborted||Ve(e)}});if(n.signal.aborted){r&&r.cleanup&&r.cleanup();return}let i=r.streamUrl||URL.createObjectURL(r.blob);window.__KD_CLEANUP&&window.__KD_CLEANUP(),window.__KD_CLEANUP=r.cleanup||null,window.__KD_ATTACH=r.attachVideo||null,rt.current&&rt.current.startsWith(`blob:`)&&URL.revokeObjectURL(rt.current),rt.current=i,r.subtitles&&r.subtitles.length>0&&(st(p=>[...r.subtitles.filter(s=>!p.some(x=>x.id===s.id)),...p]),gt(c=>c||r.subtitles[0].id)),';
  if (!html.includes(ktOrig)) throw new Error('Missing Kt hook point');
  html = html.replace(ktOrig, ktPatch);

  const ktToastOrig =
    't!=null&&t.reasonToast?Lt(t.reasonToast):Lt(`${r.codecLabel} · ${r.mode===`remux`?`Fast Remux`:`Software Decoded`}`)';
  const ktToastPatch =
    't!=null&&t.reasonToast?Lt(t.reasonToast):Lt(r.audioCodecRaw===``?`${r.codecLabel} · No audio track in file`:`${r.codecLabel} · ${r.mode===`remux`?`Fast Remux`:`Software Decoded`}`)';
  if (!html.includes(ktToastOrig)) throw new Error('Missing Kt toast hook point');
  html = html.replace(ktToastOrig, ktToastPatch);

  // 5. Patch rt.current cleanup (both occurrences) to invoke window.__KD_CLEANUP
  const rtOrig = 'rt.current&&(URL.revokeObjectURL(rt.current),rt.current=null)';
  const rtPatch =
    'rt.current&&(rt.current.startsWith(`blob:`)&&URL.revokeObjectURL(rt.current),rt.current=null),window.__KD_CLEANUP&&(window.__KD_CLEANUP(),window.__KD_CLEANUP=null),window.__KD_ATTACH=null';
  if (!html.includes(rtOrig)) throw new Error('Missing rt.current cleanup hook point');
  html = html.split(rtOrig).join(rtPatch);

  // 6. Patch <video> ref in uE to attach MSE / stream listeners synchronously
  const vidRefOrig = 'ref:l,src:x,preload:`auto`,autoPlay:!0,playsInline:!0,';
  const vidRefPatch =
    'ref:el=>{if(l.current&&l.current!==el&&l.current.__kdDetach){l.current.__kdDetach();l.current.__kdDetach=null}l.current=el;if(el&&window.__KD_ATTACH&&el.__kdSrc!==x){el.__kdSrc=x;el.__kdDetach&&el.__kdDetach();el.__kdDetach=window.__KD_ATTACH(el)}},src:x,preload:`auto`,autoPlay:!0,playsInline:!0,';
  if (!html.includes(vidRefOrig)) throw new Error('Missing <video> ref hook point');
  html = html.replace(vidRefOrig, vidRefPatch);

  // 7. Patch m7(e) to skip writing >120MB video blobs to IndexedDB FALLBACK_FILES
  const m7Orig = 'async function m7(e){if(e.length===0)return 0;';
  const m7Patch =
    'async function m7(e){e=e.filter(x=>!x||!x.blob||x.blob.size<=125829120);if(e.length===0)return 0;';
  if (!html.includes(m7Orig)) throw new Error('Missing m7 hook point');
  html = html.replace(m7Orig, m7Patch);

  // 8. Patch aE.decodeSegment to use our diagnostic/retry-capable WASM EAC3/DTS decoder
  const decodeSegOrig =
    'async decodeSegment(e,t){let n=this.ffmpeg;if(!n)return null;let r=`/seg_${this.counter++}.raw`;try{let i=await n.exec([`-hide_banner`,`-loglevel`,`error`,`-probesize`,`3000000`,`-analyzeduration`,`1000000`,`-ss`,e.toFixed(6),`-i`,this.inputPath,`-t`,t.toFixed(6),`-map`,`0:a:${this.opts.audioStreamIndex??0}`,`-vn`,`-sn`,`-dn`,`-ac`,`2`,`-ar`,String($T),`-f`,`f32le`,r]);if(this.destroyed||i!==0)return null;let a=await n.readFile(r);if(!(a instanceof Uint8Array)||a.byteLength<8)return e+t>=(this.opts.durationSec||1/0)-.1?this.silentSegment(e,t):null;let o=new Float32Array(a.byteLength>>2);new Uint8Array(o.buffer).set(a.subarray(0,o.length*4));let s=o.length>>1,c=this.opts.ctx.createBuffer(2,s,$T),l=c.getChannelData(0),u=c.getChannelData(1);for(let e=0,t=0;e<s;e+=1,t+=2)l[e]=o[t],u[e]=o[t+1];return{start:e,end:e+s/$T,buffer:c}}catch{return null}finally{await n.deleteFile(r).catch(()=>{})}}';
  const decodeSegPatch =
    'async decodeSegment(e,t){let n=this.ffmpeg;if(!n)return null;let r=`/seg_${this.counter++}.raw`,__kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.decodeWasmAudioSegment){return __kb.decodeWasmAudioSegment({ffmpeg:n,inputPath:this.inputPath,outPath:r,startSec:e,lenSec:t,audioStreamIndex:this.opts.audioStreamIndex??0,durationSec:this.opts.durationSec||0,ctx:this.opts.ctx,isDestroyed:()=>this.destroyed})}return null}';
  if (!html.includes(decodeSegOrig)) throw new Error('Missing aE.decodeSegment hook point');
  html = html.replace(decodeSegOrig, decodeSegPatch);

  // 9. Reuse pre-unlocked AudioContext in WebAudio stream mode & keep resume listeners persistent
  const sharedCtxOrig = 'let i=new e,a=t?i.createGain():i.createMediaElementSource(n);';
  const sharedCtxPatch =
    'let __kbCtx=window.__KURODECK_VIDEO_BRIDGE__,i=(t&&__kbCtx&&__kbCtx.getUnlockedAudioContext&&__kbCtx.getUnlockedAudioContext())||new e,a=t?i.createGain():i.createMediaElementSource(n);';
  if (!html.includes(sharedCtxOrig)) throw new Error('Missing AudioContext creation hook point');
  html = html.replace(sharedCtxOrig, sharedCtxPatch);

  const closeCtxOrig = 'm.current&&(m.current.close().catch(()=>{}),m.current=null)';
  const closeCtxPatch =
    'm.current&&((!(window.__KURODECK_VIDEO_BRIDGE__&&window.__KURODECK_VIDEO_BRIDGE__.isSharedAudioContext&&window.__KURODECK_VIDEO_BRIDGE__.isSharedAudioContext(m.current))&&m.current.close().catch(()=>{})),h.current&&h.current.disconnect(),m.current=null)';
  if (!html.includes(closeCtxOrig)) throw new Error('Missing AudioContext close hook point');
  html = html.split(closeCtxOrig).join(closeCtxPatch);

  const ctxRegOrig = 'm.current=i,g.current=s,h.current=c,_.current=!0,v.current=r';
  const ctxRegPatch =
    'm.current=i,g.current=s,h.current=c,_.current=!0,v.current=r,window.__KURODECK_VIDEO_BRIDGE__&&window.__KURODECK_VIDEO_BRIDGE__.registerAudioContext&&window.__KURODECK_VIDEO_BRIDGE__.registerAudioContext(i)';
  if (!html.includes(ctxRegOrig)) throw new Error('Missing AudioContext registration hook point');
  html = html.replace(ctxRegOrig, ctxRegPatch);

  // 10. Patch Jt(e) to use zero-OOM getVideoWorkerSource (loopback WORKERFS Range on large native files), skip zero-audio cleanly, and respect Data Saver
  const jtOrig =
    'let Jt=(0,L.useCallback)(async e=>{if(tt.current)return;tt.current=!0;let t=++nt.current;$e(!0),Lt(`Starting audio decoder (E-AC3 / DTS)…`);try{var n,r;let i=e.file??await m9(e);if(!i)throw Error(`Could not read the audio track from storage.`);if(t!==nt.current)return;y.current=!0,on.current();let a=m.current,o=b.current;if(!a||!o)throw Error(`Web Audio is not available here.`);if(a.state===`suspended`){a.resume().catch(()=>{});let e=()=>{a.resume().catch(()=>{})};window.addEventListener(`pointerdown`,e,{once:!0}),window.addEventListener(`keydown`,e,{once:!0})}let s=new aE({file:i,ext:((n=e.name.split(`.`).pop())==null?void 0:n.toLowerCase())||`mkv`,ctx:a,output:o,durationSec:((r=l.current)==null?void 0:r.duration)||e.durationSec||0,onError:e=>{t===nt.current&&Lt(e)},onFirstAudio:()=>{t===nt.current&&($e(!1),Lt(`Audio ready`))}});if(await s.init(),t!==nt.current){s.destroy();return}et.current=s,Xe(!0)}catch(e){if(t!==nt.current)return;y.current=!1,$e(!1),Lt(e instanceof Error?e.message:`Could not decode this audio track.`)}},[Lt]);';
  const jtPatch =
    'let Jt=(0,L.useCallback)(async e=>{if(tt.current)return;tt.current=!0;let t=++nt.current,$b=window.__KURODECK_VIDEO_BRIDGE__;try{if($b&&$b.checkAudioRequirementForNativeVideo){let __chk=await $b.checkAudioRequirementForNativeVideo(e,m9);if(t!==nt.current)return;if(__chk.status===`no-audio-track`){tt.current=!1,$e(!1),Lt(`This video file has no audio track`);return}}$e(!0),Lt(`Starting audio decoder (E-AC3 / DTS)…`);var n,r;let i=e.file??($b&&$b.getVideoWorkerSource?await $b.getVideoWorkerSource(e,m9):await m9(e));if(!i)throw Error(`Could not read the audio track from storage.`);if(t!==nt.current)return;y.current=!0,on.current();let a=m.current,o=b.current;if(!a||!o)throw Error(`Web Audio is not available here.`);if(a.state===`suspended`){a.resume().catch(()=>{});let __r=()=>{a.resume().then(()=>{et.current&&l.current&&(et.current.seek(l.current.currentTime),!l.current.paused&&et.current.play(l.current.currentTime,l.current.playbackRate))}).catch(()=>{})};Lt(`Tap screen to enable audio`),window.addEventListener(`pointerdown`,__r),window.addEventListener(`touchend`,__r),window.addEventListener(`click`,__r),window.addEventListener(`keydown`,__r)}let __fallback=async __msg=>{if(t!==nt.current)return;$e(!1),y.current=!1,Xe(!1),et.current&&(et.current.destroy(),et.current=null);if(qe.current===`none`&&!($b&&$b.shouldAvoidRemoteVideoUpload&&$b.shouldAvoidRemoteVideoUpload())&&$b&&$b.checkServerVideoAvailable&&await $b.checkServerVideoAvailable()){if(t!==nt.current)return;qe.current=`remux-or-auto`,Kt(e,{forceTranscode:!1,reasonToast:`Converting audio via Universal Engine…`});return}Lt(__msg||`Could not decode this audio track.`)};let s=new aE({file:i,ext:((n=e.name.split(`.`).pop())==null?void 0:n.toLowerCase())||`mkv`,ctx:a,output:o,durationSec:((r=l.current)==null?void 0:r.duration)||e.durationSec||0,onError:m=>{void __fallback(m)},onFirstAudio:()=>{t===nt.current&&($e(!1),Lt(a.state===`suspended`?`Tap screen to enable audio`:`Audio ready`))}});if(await s.init(),t!==nt.current){s.destroy();return}et.current=s,Xe(!0)}catch(err){if(t!==nt.current)return;y.current=!1,Xe(!1),$e(!1);if(qe.current===`none`&&!($b&&$b.shouldAvoidRemoteVideoUpload&&$b.shouldAvoidRemoteVideoUpload())&&$b&&$b.checkServerVideoAvailable&&!($b.isKnownNoAudio&&$b.isKnownNoAudio(e))&&await $b.checkServerVideoAvailable()){if(t!==nt.current)return;qe.current=`remux-or-auto`,Kt(e,{forceTranscode:!1,reasonToast:`Converting audio via Universal Engine…`});return}Lt(err instanceof Error?err.message:`Could not decode this audio track.`)}},[Lt,Kt]);';
  if (!html.includes(jtOrig)) throw new Error('Missing Jt hook point');
  html = html.replace(jtOrig, jtPatch);

  // 11. Guard the 1.2s webkitAudioDecodedByteCount interval against zero-audio files
  const intervalOrig =
    'typeof n.webkitAudioDecodedByteCount==`number`&&n.webkitAudioDecodedByteCount===0&&Jt(e)';
  const intervalPatch =
    'typeof n.webkitAudioDecodedByteCount==`number`&&n.webkitAudioDecodedByteCount===0&&(()=>{let __kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.isKnownNoAudio&&__kb.isKnownNoAudio(e))return;if(__kb&&__kb.checkAudioRequirementForNativeVideo){__kb.checkAudioRequirementForNativeVideo(e,m9).then(r=>{r.status===`no-audio-track`?Lt(`This video file has no audio track`):!tt.current&&!Ye&&!rt.current&&Jt(e)}).catch(()=>Jt(e));return}Jt(e)})()';
  if (!html.includes(intervalOrig)) throw new Error('Missing webkitAudioDecodedByteCount hook point');
  html = html.replace(intervalOrig, intervalPatch);

  // 12. On native <video> metadata load, immediately check if EAC3/AC3/DTS audio decoder is needed or if file has no audio
  const metaOrig =
    'onLoadedMetadata:e=>{let t=e.currentTarget;O(Number.isFinite(t.duration)?t.duration:0),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P}';
  const metaPatch =
    'onLoadedMetadata:ev=>{let t=ev.currentTarget;O(Number.isFinite(t.duration)?t.duration:0),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P;if(!rt.current&&!Ye&&!tt.current&&qe.current===`none`){let __kb=window.__KURODECK_VIDEO_BRIDGE__;__kb&&__kb.checkAudioRequirementForNativeVideo&&__kb.checkAudioRequirementForNativeVideo(e,m9).then(__ar=>{__ar.status===`no-audio-track`?Lt(`This video file has no audio track`):__ar.status===`needs-sw-audio`&&!tt.current&&!Ye&&!rt.current&&Jt(e)}).catch(()=>{})}}';
  if (!html.includes(metaOrig)) throw new Error('Missing onLoadedMetadata hook point');
  html = html.replace(metaOrig, metaPatch);

  // 13. Resume AudioContext and re-sync aE on any video surface tap
  const tapOrig = 'le?V(!1):Wt()';
  const tapPatch =
    '(m.current&&m.current.state===`suspended`&&m.current.resume().then(()=>{et.current&&l.current&&(et.current.seek(l.current.currentTime),!l.current.paused&&et.current.play(l.current.currentTime,l.current.playbackRate))}).catch(()=>{}),l.current&&l.current.paused&&l.current.play().catch(()=>{}),le?V(!1):Wt())';
  if (!html.includes(tapOrig)) throw new Error('Missing video tap resume hook point');
  html = html.replace(tapOrig, tapPatch);

  // 14. Rebrand all user-facing titles and copy to NEXUS #1 (majuscule)
  html = html.split('Symphony No. 9').join('NEXUS #1');
  html = html.split('<meta name="apple-mobile-web-app-title" content="Symphony 9" />').join('<meta name="apple-mobile-web-app-title" content="NEXUS #1" />');
  html = html.split('Save self-contained symphony-no-9.html offline app').join('Save self-contained nexus-1.html offline app');
  html = html.split('Save self-contained symphony-no-9.html to your device').join('Save self-contained nexus-1.html to your device');
  html = html.split('(`symphony-no-9.html`)').join('(`nexus-1.html`)');
  html = html.split('Download symphony-no-9.html').join('Download nexus-1.html');
  html = html.split('Downloading symphony-no-9.html').join('Downloading nexus-1.html');
  html = html.split('r.download=`symphony-no-9.html`').join('r.download=`nexus-1.html`');

  // 15. Sync live App state, FFmpeg offline bridge, external file opener, & PC audio controls to window.__NEXUS_HUB__
  const appSyncOrig =
    'ci=si?pt:null;return(0,$.jsxs)(`div`,{className:`relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`,';
  const appSyncPatch =
    'ci=si?pt:null;(0,L.useEffect)(()=>{window.__KURODECK_VIDEO_BRIDGE__=Object.assign(window.__KURODECK_VIDEO_BRIDGE__||{},{getFFmpeg:sS,workerFs:X9.WORKERFS,getFile:m9});window.__NEXUS_AUDIO_PLAYER_CONTROLS__={togglePlayPause:Pr,seekDelta:d=>{let el=P.current;if(el)Fr(Math.max(0,Math.min((Number.isFinite(el.duration)?el.duration:ue||Nr||0)||999999,(el.currentTime||0)+d)))},adjustVolume:d=>Ir((ve.current||0)+d),toggleMute:()=>{if(ve.current>.01){window.__NX_PREV_VOL__=ve.current,Ir(0)}else Ir(window.__NX_PREV_VOL__||.95)},openSearch:()=>{let nh=window.__NEXUS_HUB__;nh&&nh.openSection&&nh.openSection(`history`)}};return()=>{delete window.__NEXUS_AUDIO_PLAYER_CONTROLS__}},[Pr,Fr,Ir,ue,Nr]);(0,L.useEffect)(()=>{let __nh=window.__NEXUS_HUB__;__nh&&__nh.syncAppState&&__nh.syncAppState({allEntries:m,audioEntries:Vn,videoEntries:Wn,pdfEntries:Hn,folders:g,trackMetaMap:Kn,videoMetaMap:qn,pdfStates:ht,playlists:te,gestureLockEnabled:gn,lockSensitiveFolders:en.lockSensitiveFolders,lockedFolderPaths:en.lockedFolderPaths,isSecurityUnlocked:_n,activeWorkspace:f,wallpaperActive:si,setWorkspace:p,playAudioTrack:(e,t)=>void xr(e,t),toggleSongFavorite:e=>void Dr(e),openPdf:zn,togglePdfStar:e=>{let t=Hn.find(t=>t.id===e);vt(n=>{let r=n[e],i={...r,id:e,starred:!(r!=null&&r.starred),lastOpenedAt:(r==null?void 0:r.lastOpenedAt)||0,addedAt:(r==null?void 0:r.addedAt)||(t==null?void 0:t.lastModified)||Date.now(),currentPage:(r==null?void 0:r.currentPage)||1,totalPages:(r==null?void 0:r.totalPages)||0,zoom:(r==null?void 0:r.zoom)||1};return Y5(i),{...n,[e]:i}})},createPlaylist:e=>{let t={id:`pl:${Date.now()}`,name:e,trackIds:[],createdAt:Date.now()};I5(t),N(e=>[...e,t])},createPlaylistWithTracks:(e,t)=>{let n={id:`pl:${Date.now()}`,name:e,trackIds:Array.from(new Set(t)),createdAt:Date.now()};I5(n),N(e=>[...e,n]),U(`Created "${e}" with ${n.trackIds.length} track(s)`)},addTrackToPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e||n.trackIds.includes(t))return n;let r={...n,trackIds:[...n.trackIds,t]};return I5(r),r}))},removeTrackFromPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e)return n;let r={...n,trackIds:n.trackIds.filter(e=>e!==t)};return I5(r),r}))},deletePlaylist:e=>{L5(e),N(t=>t.filter(t=>t.id!==e))},clearRecentlyPlayed:()=>{let e=[];j(t=>{let n={...t};for(let[r,i]of Object.entries(t))if(i.lastPlayedAt>0){let t={...i,lastPlayedAt:0};n[r]=t,e.push(t)}return n});for(let t of e)N5(t);U(`Cleared playback history`)},openGestureSecurity:K,requestUnlockFolder:(e,t,n)=>G(e,t,n),toggleFolderSensitive:Rn,lockNow:W,openPermissions:()=>k(!0),uploadToFolder:qr,createFolder:Kr,getVideoFile:e=>m9(e),injectAndOpenEntry:e=>{if(!e)return;h(p=>p.some(x=>x.id===e.id)?p:[e,...p]);if(e.category===`pdf`){zn(e),p(`pdf`);return}if(e.category===`audio`){setTimeout(()=>{void xr(e.id,[e.id,...Vn.map(a=>a.id)]),p(`audio`)},60)}},onExportStandaloneHtml:()=>void Bn(),openFolderPicker:ar,showToast:U})},[m,Vn,Wn,Hn,g,Kn,qn,ht,te,gn,en,_n,f,si]);return(0,$.jsxs)(`div`,{className:`relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`,';
  if (!html.includes(appSyncOrig)) throw new Error('Missing appSync hook point');
  html = html.replace(appSyncOrig, appSyncPatch);

  // 16. Sync DE controls (activeTab, setTab, openVideo) & register Android Back handler at a standalone statement boundary
  const deSyncOrig = '(0,L.useEffect)(()=>{Kn?Xn(!0):(Ii(),$n(!1),tr(!1))},[Kn,Ii]);';
  const deSyncPatch =
    '(0,L.useEffect)(()=>{Kn?Xn(!0):(Ii(),$n(!1),tr(!1))},[Kn,Ii]);(0,L.useEffect)(()=>{let __nh=window.__NEXUS_HUB__;__nh&&__nh.syncDeControls&&__nh.syncDeControls({activeTab:an,setTab:on,openVideo:ri});window.__NEXUS_BACK_HANDLER__=()=>{if(__nh&&__nh.hasOpenModal&&__nh.hasOpenModal()){__nh.closeModal&&__nh.closeModal();try{document.dispatchEvent(new KeyboardEvent(`keydown`,{key:`Escape`,bubbles:!0}))}catch{}return!0}if(window.__NEXUS_CLOSE_VIDEO__){window.__NEXUS_CLOSE_VIDEO__();return!0}if(Kn){qn(!1);return!0}return!1}},[an,Kn]);';
  if (!html.includes(deSyncOrig)) throw new Error('Missing deSync hook point');
  html = html.replace(deSyncOrig, deSyncPatch);

  // 17. Allow switching to Videos or Most played tab even when library is empty (keep Songs onboarding clean)
  const deEmptyVidTabOrig = 'e.length===0&&t.length===0?w?';
  const deEmptyVidTabPatch = 'e.length===0&&t.length===0&&an!==`videos`&&an!==`most-played`?w?';
  if (!html.includes(deEmptyVidTabOrig)) throw new Error('Missing deEmptyVidTab hook point');
  html = html.replace(deEmptyVidTabOrig, deEmptyVidTabPatch);

  // 17b. Put Most played tab right alongside Audiobooks and Songs (no Links or Queue tab)
  const ceOrig = 'var CE=[`videos`,`songs`,`audiobooks`,`recent`,`library`,`folders`,`artists`,`albums`,`queue`]';
  const cePatch = 'var CE=[`videos`,`songs`,`audiobooks`,`most-played`,`recent`,`library`,`folders`,`artists`,`albums`]';
  if (!html.includes(ceOrig)) throw new Error('Missing CE tabs array hook point');
  html = html.replace(ceOrig, cePatch);

  const tabBarOrig =
    '{id:`audiobooks`,label:`Audiobooks`,icon:(0,$.jsx)(ge,{className:`h-3.5 w-3.5 shrink-0`})},{id:`recent`,label:`Recent`}';
  const tabBarPatch =
    '{id:`audiobooks`,label:`Audiobooks`,icon:(0,$.jsx)(ge,{className:`h-3.5 w-3.5 shrink-0`})},{id:`most-played`,label:`Most played`,icon:(0,$.jsxs)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`line`,{x1:`6`,y1:`20`,x2:`6`,y2:`12`}),(0,$.jsx)(`line`,{x1:`12`,y1:`20`,x2:`12`,y2:`4`}),(0,$.jsx)(`line`,{x1:`18`,y1:`20`,x2:`18`,y2:`9`})]})},{id:`recent`,label:`Recent`}';
  if (!html.includes(tabBarOrig)) throw new Error('Missing top tabBar Audiobooks/Recent hook point');
  html = html.replace(tabBarOrig, tabBarPatch);

  // Shift indices 3..8 -> 4..9 in descending order before inserting Slide 3 (Most played)
  for (const [oldIdx, newIdx] of [
    ['qi-8', 'qi-9'],
    ['qi-7', 'qi-8'],
    ['qi-6', 'qi-7'],
    ['qi-5', 'qi-6'],
    ['qi-4', 'qi-5'],
    ['qi-3', 'qi-4'],
  ]) {
    if (!html.includes(oldIdx)) throw new Error(`Missing slide index hook: ${oldIdx}`);
    html = html.split(oldIdx).join(newIdx);
  }

  const mostPlayedSlideAnchor =
    '`book-${e.id}`)})})]})]})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-4)<=1&&';
  const mostPlayedSlidePatch =
    '`book-${e.id}`)})})]})]})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-3)<=1&&(0,$.jsx)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountMostPlayedPanel&&window.__NEXUS_HUB__.mountMostPlayedPanel(el)}})}),(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa||Ca.pickMode?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-4)<=1&&';
  if (!html.includes(mostPlayedSlideAnchor)) throw new Error('Missing mostPlayedSlideAnchor hook point');
  html = html.replace(mostPlayedSlideAnchor, mostPlayedSlidePatch);

  // 17c. Always show numeric play-count badge on EE song/audiobook rows whenever playCount > 0
  const eeRowRightOrig =
    '):(0,$.jsxs)($.Fragment,{children:[(t.addedAt>0||e.lastModified>0)&&(0,$.jsx)(`p`,{className:`font-mono text-[11px] font-medium tabular-nums`,style:{color:s},children:H7(t.addedAt||e.lastModified)}),(0,$.jsx)(`p`,{className:`font-mono text-[11px] text-zinc-300/85 tabular-nums`,children:t.duration>0?n9(t.duration):e.extension.toUpperCase()})]})';
  const eeRowRightPatch =
    '):(0,$.jsxs)($.Fragment,{children:[t.playCount>0?(0,$.jsx)(`span`,{className:`mb-0.5 inline-flex min-w-[24px] items-center justify-center rounded-md border border-white/20 bg-white/15 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white`,title:`Played ${t.playCount} times`,children:t.playCount}):(t.addedAt>0||e.lastModified>0)&&(0,$.jsx)(`p`,{className:`font-mono text-[11px] font-medium tabular-nums`,style:{color:s},children:H7(t.addedAt||e.lastModified)}),(0,$.jsx)(`p`,{className:`font-mono text-[11px] text-zinc-300/85 tabular-nums`,children:t.duration>0?n9(t.duration):e.extension.toUpperCase()})]})';
  if (!html.includes(eeRowRightOrig)) throw new Error('Missing EE playCount badge hook point');
  html = html.replace(eeRowRightOrig, eeRowRightPatch);

  // 18. Mount Transparent 8-Tile Hub at the top of DE Videos slide (NOT in Songs)
  const deVideosMountOrig =
    'Math.abs(+qi)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Saved Videos`})';
  const deVideosMountPatch =
    'Math.abs(+qi)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsx)(`div`,{className:`px-3 pt-3 pb-2`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Saved Videos`})';
  if (!html.includes(deVideosMountOrig)) throw new Error('Missing deVideosMount hook point');
  html = html.replace(deVideosMountOrig, deVideosMountPatch);

  // 19. Add Video-to-MP3 & monochrome Favorite Heart buttons on each video row in DE Videos tab
  const deVidRowOrig =
    'style:t?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-xs font-medium tabular-nums text-zinc-300/80`,children:c})]})]})]},e.id)})})]})})';
  const deVidRowPatch =
    'style:t?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-xs font-medium tabular-nums text-zinc-300/80`,children:c})]})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-11 shrink-0 items-center justify-center rounded-xl px-1.5 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)})})]})})';
  if (!html.includes(deVidRowOrig)) throw new Error('Missing deVidRow hook point');
  html = html.replace(deVidRowOrig, deVidRowPatch);

  // 20. Add monochrome Favorite Heart button in uE VideoPlayer + record video history
  const uEFavOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>void vn(),"aria-label":`Cast video`,title:`Cast / Screen Mirror`,className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`,children:(0,$.jsx)(we,{className:`h-5 w-5`})})';
  const uEFavPatch =
    '(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/15`}),' +
    uEFavOrig;
  if (!html.includes(uEFavOrig)) throw new Error('Missing uEFav hook point');
  html = html.replace(uEFavOrig, uEFavPatch);

  const uEPlayOrig = 'onPlay:()=>{w(!0),ke(!1),je(null)},';
  const uEPlayPatch =
    'onPlay:()=>{w(!0),ke(!1),je(null),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.recordVideoHistory&&window.__NEXUS_HUB__.recordVideoHistory(e,(l.current&&l.current.currentTime)||0,(l.current&&l.current.duration)||D||0)},';
  if (!html.includes(uEPlayOrig)) throw new Error('Missing uEPlay hook point');
  html = html.replace(uEPlayOrig, uEPlayPatch);

  const uETimeOrig =
    'onTimeUpdate:e=>{let t=performance.now();(le||Qt||_e||t-We.current>=950)&&(We.current=t,E(e.currentTarget.currentTime))},';
  const uETimePatch =
    'onTimeUpdate:ev=>{let t=performance.now(),__thr=le||Qt||_e?250:950;t-We.current>=__thr&&(We.current=t,E(ev.currentTarget.currentTime),LT(D||(ev.currentTarget&&ev.currentTarget.duration)||0,ev.currentTarget.currentTime||0,!ev.currentTarget.paused,P||1)),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.recordVideoHistory&&window.__NEXUS_HUB__.recordVideoHistory(e,ev.currentTarget.currentTime||0,ev.currentTarget.duration||D||0)},';
  if (!html.includes(uETimeOrig)) throw new Error('Missing uETime hook point');
  html = html.replace(uETimeOrig, uETimePatch);

  // 21. Sync eD controls at a standalone statement boundary & mount Transparent 8-Tile Hub at the top of Internal File Manager root
  const edSyncOrig =
    'default:return(0,$.jsx)(He,{className:`h-5 w-5 text-zinc-400`})}};return(0,$.jsxs)(`div`,{className:`flex h-full flex-col text-zinc-100';
  const edSyncPatch =
    'default:return(0,$.jsx)(He,{className:`h-5 w-5 text-zinc-400`})}};(0,L.useEffect)(()=>{let __nh=window.__NEXUS_HUB__;__nh&&__nh.syncEdControls&&__nh.syncEdControls({openFolder:te,setFilter:ne,openVideo:pe})},[]);return(0,$.jsxs)(`div`,{className:`flex h-full flex-col text-zinc-100';
  if (!html.includes(edSyncOrig)) throw new Error('Missing edSync hook point');
  html = html.replace(edSyncOrig, edSyncPatch);

  const edRootOrig = '!ze&&M===``&&(0,$.jsxs)(`section`,{"aria-label":`Recent audio files and PDFs`,';
  const edRootPatch =
    '!ze&&M===``&&(0,$.jsx)(`div`,{className:`px-4 pt-3 pb-1`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}}),' +
    edRootOrig;
  if (!html.includes(edRootOrig)) throw new Error('Missing edRoot hook point');
  html = html.replace(edRootOrig, edRootPatch);

  // 22. Boost audio/video player responsiveness: smaller initial WASM audio chunk, rAF-coalesced high-sensitivity touch gestures, and zero GPU-stalling video overlay blurs
  const aeSizesOrig = 'var $T=48e3,eE=4,tE=20,nE=45,rE=20,iE=3,';
  const aeSizesPatch = 'var $T=48e3,eE=2.5,tE=10,nE=36,rE=16,iE=3,';
  if (!html.includes(aeSizesOrig)) throw new Error('Missing aE sizes hook point');
  html = html.replace(aeSizesOrig, aeSizesPatch);

  const snCnOrig =
    'Sn=e=>{var t;let n=Pt.current;if(!n.active||pe||it)return;let r=e.clientX-n.startX,i=e.clientY-n.startY,a=(t=c.current)==null?void 0:t.getBoundingClientRect(),o=(a==null?void 0:a.width)||Ft.w,s=(a==null?void 0:a.height)||Ft.h;if(n.mode===`none`){if(Math.abs(r)<16&&Math.abs(i)<16)return;n.mode=Math.abs(r)>Math.abs(i)*1.25?`seek`:(n.startX-((a==null?void 0:a.left)||0))/o<.45?`brightness`:`volume`}if(n.mode===`brightness`){let e=-i/Math.max(180,s*.55),t=Math.min(1,Math.max(.15,n.startBrightness+e));ne(t),Rt({type:`brightness`,label:`Brightness ${Math.round(t*100)}%`,pct:Math.round(t*100)},0)}else if(n.mode===`volume`){let e=-i/Math.max(180,s*.55),t=Math.min(1,Math.max(0,n.startVolume+e));te(t===0),A(t),Rt({type:`volume`,label:`Volume ${Math.round(t*100)}%`,pct:Math.round(t*100)},0)}else if(n.mode===`seek`){var u;let e=D||((u=l.current)==null?void 0:u.duration)||0;if(e>0){let t=r/Math.max(240,o)*Math.min(120,Math.max(40,e*.35)),i=Math.min(e,Math.max(0,n.startTime+t));n.previewTime=i;let a=Math.round(i-n.startTime);Rt({type:`seek`,label:`${n9(i)} (${a>=0?`+${a}s`:`${a}s`})`},0)}}},Cn=e=>{var t;let n=Pt.current;if(!n.active)return;if(Pt.current.active=!1,n.mode===`seek`){l.current&&(l.current.currentTime=n.previewTime,E(n.previewTime)),Rt({type:`seek`,label:n9(n.previewTime)},750);return}if(n.mode===`brightness`||n.mode===`volume`){Rt({type:n.mode,label:n.mode===`brightness`?`Brightness ${Math.round(N*100)}%`:`Volume ${Math.round(k*100)}%`,pct:n.mode===`brightness`?Math.round(N*100):Math.round(k*100)},750);return}if(pe||it)return;let r=(t=c.current)==null?void 0:t.getBoundingClientRect(),i=(r==null?void 0:r.width)||Ft.w,a=(e.clientX-((r==null?void 0:r.left)||0))/i,o=a<.33?`left`:a>.67?`right`:`center`,s=performance.now();o!==`center`&&Nt.current.side===o&&s-Nt.current.time<280?(Nt.current.time=0,cn(o===`left`?-10:10),Mt(o),window.setTimeout(()=>Mt(null),550)):(Nt.current={time:s,side:o},' +
    tapPatch +
    ')};';
  const snCnPatch =
    'Sn=e=>{var t;let n=Pt.current;if(!n.active||pe||it)return;let r=e.clientX-n.startX,i=e.clientY-n.startY,a=(t=c.current)==null?void 0:t.getBoundingClientRect(),o=(a==null?void 0:a.width)||Ft.w,s=(a==null?void 0:a.height)||Ft.h;if(n.mode===`none`){if(Math.abs(r)<7&&Math.abs(i)<7)return;n.mode=Math.abs(r)>Math.abs(i)*1.15?`seek`:(n.startX-((a==null?void 0:a.left)||0))/o<.45?`brightness`:`volume`}if(n.mode===`brightness`){let e=-i/Math.max(150,s*.48),t=Math.min(1,Math.max(.15,n.startBrightness+e));n.__nextB=t}else if(n.mode===`volume`){let e=-i/Math.max(150,s*.48),t=Math.min(1,Math.max(0,n.startVolume+e));n.__nextV=t;if(l.current){l.current.muted=t===0,l.current.volume=t}if(et.current&&et.current.setVolume)et.current.setVolume(t)}else if(n.mode===`seek`){var u;let e=D||((u=l.current)==null?void 0:u.duration)||0;if(e>0){let t=r/Math.max(220,o)*Math.min(160,Math.max(45,e*.4)),i=Math.min(e,Math.max(0,n.startTime+t));n.previewTime=i}}if(!window.__kdHudRaf){window.__kdHudRaf=requestAnimationFrame(()=>{window.__kdHudRaf=0;let p=Pt.current;if(!p.active)return;if(p.mode===`brightness`&&p.__nextB!=null){ne(p.__nextB),Rt({type:`brightness`,label:`Brightness ${Math.round(p.__nextB*100)}%`,pct:Math.round(p.__nextB*100)},0)}else if(p.mode===`volume`&&p.__nextV!=null){te(p.__nextV===0),A(p.__nextV),Rt({type:`volume`,label:`Volume ${Math.round(p.__nextV*100)}%`,pct:Math.round(p.__nextV*100)},0)}else if(p.mode===`seek`){let d=Math.round(p.previewTime-p.startTime);Rt({type:`seek`,label:`${n9(p.previewTime)} (${d>=0?`+${d}s`:`${d}s`})`},0)}})}},Cn=e=>{var t;let n=Pt.current;if(!n.active)return;if(window.__kdHudRaf){cancelAnimationFrame(window.__kdHudRaf),window.__kdHudRaf=0}if(Pt.current.active=!1,n.mode===`seek`){l.current&&(l.current.currentTime=n.previewTime,E(n.previewTime)),Rt({type:`seek`,label:n9(n.previewTime)},700);return}if(n.mode===`brightness`&&n.__nextB!=null){ne(n.__nextB),Rt({type:`brightness`,label:`Brightness ${Math.round(n.__nextB*100)}%`,pct:Math.round(n.__nextB*100)},700);return}if(n.mode===`volume`&&n.__nextV!=null){te(n.__nextV===0),A(n.__nextV),Rt({type:`volume`,label:`Volume ${Math.round(n.__nextV*100)}%`,pct:Math.round(n.__nextV*100)},700);return}if(n.mode===`brightness`||n.mode===`volume`){Rt({type:n.mode,label:n.mode===`brightness`?`Brightness ${Math.round(N*100)}%`:`Volume ${Math.round(k*100)}%`,pct:n.mode===`brightness`?Math.round(N*100):Math.round(k*100)},700);return}if(pe||it)return;let r=(t=c.current)==null?void 0:t.getBoundingClientRect(),i=(r==null?void 0:r.width)||Ft.w,a=(e.clientX-((r==null?void 0:r.left)||0))/i,o=a<.33?`left`:a>.67?`right`:`center`,s=performance.now();o!==`center`&&Nt.current.side===o&&s-Nt.current.time<240?(Nt.current.time=0,cn(o===`left`?-10:10),Mt(o),window.setTimeout(()=>Mt(null),500)):(Nt.current={time:s,side:o},' +
    tapPatch +
    ')};';
  if (!html.includes(snCnOrig)) throw new Error('Missing Sn/Cn hook point');
  html = html.replace(snCnOrig, snCnPatch);

  for (const [bOrig, bPatch] of [
    ['rounded-full bg-black/70 px-3 py-1.5 text-[11px] text-zinc-200 backdrop-blur', 'rounded-full bg-black/80 px-3 py-1.5 text-[11px] text-zinc-200'],
    ['rounded-full border border-white/15 bg-black/70 px-4 py-2 text-xs font-medium text-white backdrop-blur-md', 'rounded-full border border-white/15 bg-black/80 px-4 py-2 text-xs font-medium text-white'],
    ['rounded-full bg-black/55 px-5 py-3 text-white backdrop-blur-sm ${At===`left`?`left-8`:`right-8`}', 'rounded-full bg-black/75 px-5 py-3 text-white ${At===`left`?`left-8`:`right-8`}'],
    ['rounded-2xl border border-white/15 bg-black/75 px-4 py-3 text-white shadow-2xl backdrop-blur-md', 'rounded-2xl border border-white/15 bg-black/85 px-4 py-3 text-white shadow-2xl'],
    ['rounded-full border border-white/15 bg-black/80 px-4 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-md', 'rounded-full border border-white/15 bg-black/85 px-4 py-1.5 text-xs font-medium text-white shadow-xl'],
  ]) {
    if (!html.includes(bOrig)) throw new Error(`Missing uE blur hook: ${bOrig}`);
    html = html.replace(bOrig, bPatch);
  }

  // 23. Add Video to MP3 button beside Add Video in Saved Videos header (links & browser removed)
  const vidHdrActionOrig =
    '(0,$.jsxs)(`div`,{className:`flex items-center gap-2`,children:[(0,$.jsx)(`input`,{ref:oi,';
  const vidHdrActionPatch =
    '(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToMp3&&window.__NEXUS_HUB__.openVideoToMp3()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:`6`,cy:`18`,r:`3`}),(0,$.jsx)(`circle`,{cx:`18`,cy:`16`,r:`3`})]}),(0,$.jsx)(`span`,{children:`Video to MP3`})]}),(0,$.jsx)(`input`,{ref:oi,';
  if (!html.includes(vidHdrActionOrig)) throw new Error('Missing vidHdrAction hook point');
  html = html.replace(vidHdrActionOrig, vidHdrActionPatch);

  // 24. Add monochrome AI Player Analyst & 1-tap Rescan buttons in top header beside Search & Settings (keep header clean; PC App lives in Settings & Workflows)
  const topHeaderBtnsOrig =
    '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,';
  const topHeaderBtnsPatch =
    '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{lt&&lt()},"aria-label":`Rescan phone songs, tags, folders and names`,title:`Rescan Songs, Tags & Folders`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0 ${C||w?`animate-spin`:``}`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8`}),(0,$.jsx)(`path`,{d:`M21 3v5h-5`})]}),(0,$.jsx)(`span`,{className:`hidden sm:inline`,children:C||w?`Scanning`:`Rescan`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openSection&&window.__NEXUS_HUB__.openSection(`ai`)},"aria-label":`AI Player Analyst`,title:`AI Player Analyst`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsx)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.9,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:(0,$.jsx)(`path`,{d:`M12 3l1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8L12 3z`})}),(0,$.jsx)(`span`,{children:`AI`})]}),(0,$.jsx)(`span`,{className:`inline-flex shrink-0`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountGridViewButton&&window.__NEXUS_HUB__.mountGridViewButton(el,`header`)}}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,';
  if (!html.includes(topHeaderBtnsOrig)) throw new Error('Missing topHeaderBtns hook point');
  html = html.replace(topHeaderBtnsOrig, topHeaderBtnsPatch);

  // 25. Add Transparent Lines Color & Letter Color studio buttons in Player Settings, plus Data Saver, Main Opener & Screen Layout controls
  const settingsLineAnchorOrig =
    '!F&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),T(`wallpapers`)},className:`flex min-h-[46px] w-full items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsx)(tn,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`4K / GIF Wallpapers`})]})';
  const settingsLineAnchorPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLetterColorModal&&window.__NEXUS_HUB__.openLetterColorModal()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{"data-nexus-letter-keep":`true`,className:`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold leading-none`,style:{borderColor:`var(--nexus-text-hex, #ffffff)`,color:`var(--nexus-text-hex, #ffffff)`},children:`A`}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Letter Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`App text & font color`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openLineColorModal&&window.__NEXUS_HUB__.openLineColorModal()},className:`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-left text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`h-5 w-5 shrink-0 rounded-full border border-white/40`,style:{backgroundColor:`var(--nexus-line-hex, #ffffff)`}}),(0,$.jsxs)(`span`,{children:[(0,$.jsx)(`span`,{className:`block font-medium text-zinc-100`,children:`Line Color`}),(0,$.jsx)(`span`,{className:`block text-[11px] text-zinc-400`,children:`Transparent borders & dividers`})]})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Custom`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDataSaverModal&&window.__NEXUS_HUB__.openDataSaverModal()},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-emerald-300`,children:`KB`}),(0,$.jsx)(`span`,{children:`Flexible Data Saver`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Flexible`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.requestSetAsMainOpener&&window.__NEXUS_HUB__.requestSetAsMainOpener(Nt)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-zinc-300`,children:`DEF`}),(0,$.jsx)(`span`,{children:`Main File Opener (PDF · Songs · Video)`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:`Default`})]}),' +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Ct&&Ct(bt===`auto`?`pc`:bt===`pc`?`android`:`auto`)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(`span`,{className:`font-mono text-[10px] font-bold text-zinc-300`,children:`UI`}),(0,$.jsx)(`span`,{children:`Screen Layout Mode`})]}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400`,children:bt===`pc`?`PC`:bt===`android`?`Android`:`Auto`})]}),' +
    settingsLineAnchorOrig;
  if (!html.includes(settingsLineAnchorOrig)) throw new Error('Missing Player Settings line color anchor');
  html = html.replace(settingsLineAnchorOrig, settingsLineAnchorPatch);

  // 25b. Add Data Saver & Main Opener buttons right above Backup & App Upgrades inside Storage & Permissions (vT)
  const vtUpgradesOrig =
    ',(0,$.jsxs)(`div`,{className:`space-y-2.5 border-t border-zinc-800/80 pt-4`,children:[(0,$.jsx)(`p`,{className:`text-xs font-medium text-amber-300/90`,children:`Backup & App Upgrades`})';
  const vtUpgradesPatch =
    ',(0,$.jsxs)(`div`,{className:`grid grid-cols-1 gap-2 sm:grid-cols-2 pt-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{t(),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openDataSaverModal&&window.__NEXUS_HUB__.openDataSaverModal()},className:`flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:`Flexible Data Saver`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{t(),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.requestSetAsMainOpener&&window.__NEXUS_HUB__.requestSetAsMainOpener()},className:`flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-zinc-100 hover:bg-white/10`,children:`Main Opener (PDF/Audio/Video)`})]})' +
    vtUpgradesOrig;
  if (!html.includes(vtUpgradesOrig)) throw new Error('Missing vT Backup & App Upgrades anchor');
  html = html.replace(vtUpgradesOrig, vtUpgradesPatch);

  // 26. Set Batman cover image as web favicon, touch icon & OpenGraph cover
  html = html.split('<link rel="icon" type="image/png" href="./favicon.png" />').join('<link rel="icon" type="image/jpeg" href="./batman-cover.jpg" /><meta property="og:image" content="./batman-cover.jpg" />');
  html = html.split('<link rel="apple-touch-icon" href="./apple-touch-icon.png" />').join('<link rel="apple-touch-icon" href="./batman-cover.jpg" />');

  // 27. Replace procedural fallback cover MT() & FT() artworkBase64 so Batman cover is used everywhere when no track art exists
  const mtOrig =
    'function MT(){if(jT)return jT;if(typeof document>`u`)return null;try{let e=document.createElement(`canvas`);e.width=512,e.height=512;let t=e.getContext(`2d`);if(!t)return null;let n=t.createLinearGradient(0,0,512,512);n.addColorStop(0,`#1f1932`),n.addColorStop(.55,`#111827`),n.addColorStop(1,`#09090b`),t.fillStyle=n,t.fillRect(0,0,512,512);let r=t.createRadialGradient(256,256,25.6,256,256,225.28);return r.addColorStop(0,`rgba(249, 115, 22, 0.28)`),r.addColorStop(1,`rgba(249, 115, 22, 0)`),t.fillStyle=r,t.fillRect(0,0,512,512),t.fillStyle=`#fde68a`,t.strokeStyle=`#fde68a`,t.lineCap=`round`,t.lineJoin=`round`,t.beginPath(),t.ellipse(214,338,38,28,-.35,0,Math.PI*2),t.fill(),t.lineWidth=22,t.beginPath(),t.moveTo(242,330),t.lineTo(242,162),t.lineTo(324,146),t.lineTo(324,186),t.lineTo(242,202),t.stroke(),jT=e.toDataURL(`image/png`),jT}catch{return null}}';
  const mtPatch =
    'function MT(){if(jT)return jT;let __kb=window.__KURODECK_VIDEO_BRIDGE__;if(__kb&&__kb.getDefaultCoverDataUrl&&!window.__nxCoverReq){window.__nxCoverReq=!0;__kb.getDefaultCoverDataUrl().then(d=>{if(d)jT=d}).catch(()=>{})}return jT||`./batman-cover.jpg`}';
  if (!html.includes(mtOrig)) throw new Error('Missing MT hook point');
  html = html.replace(mtOrig, mtPatch);

  const ftOrig =
    'artworkBase64:l||void 0,preferHardwareDecoder:!0,isVideo:!1';
  const ftPatch =
    'artworkBase64:(d&&d.startsWith(`data:`)?d:l)||void 0,preferHardwareDecoder:!0,isVideo:!!e.isVideo';
  if (!html.includes(ftOrig)) throw new Error('Missing FT artworkBase64 hook point');
  html = html.replace(ftOrig, ftPatch);
  html = html.split('/pwa-192x192.png').join('./batman-cover.jpg').split('/pwa-512x512.png').join('./batman-cover.jpg');

  // 28. Wire uE VideoPlayer into full MediaNotification, MediaSession & PC Workflow controls + natural screen-off sleep
  const ueLifeOrig =
    '(0,L.useEffect)(()=>{if(e)return()=>{E9({keepScreenOn:!1,preferHighRes:!0})}},[e]),';
  const ueLifePatch =
    '(0,L.useEffect)(()=>{if(e)return()=>{E9({keepScreenOn:!1,preferHighRes:!0}),zT()}},[e]),(0,L.useEffect)(()=>{if(!e){window.__NEXUS_CLOSE_VIDEO__=null,window.__NEXUS_VIDEO_PLAYER_CONTROLS__=null;return}window.__NEXUS_CLOSE_VIDEO__=()=>{i&&i()};window.__NEXUS_VIDEO_PLAYER_CONTROLS__={togglePlayPause:sn,seekDelta:cn,adjustVolume:d=>{let nv=Math.min(1,Math.max(0,(l.current?l.current.volume:k)+d));te(nv===0),A(nv),l.current&&(l.current.muted=nv===0,l.current.volume=nv),et.current&&et.current.setVolume&&et.current.setVolume(nv)},toggleMute:()=>{let m=l.current?!l.current.muted:!0;te(m),l.current&&(l.current.muted=m),et.current&&et.current.setVolume&&et.current.setVolume(m?0:k)},togglePiP:_n,toggleFullscreen:()=>{try{document.fullscreenElement?document.exitFullscreen():c.current&&c.current.requestFullscreen&&c.current.requestFullscreen()}catch{}}};let vn=e.name.replace(/\\.[^.]+$/,``),v=l.current,dur=D>0?D:(v&&Number.isFinite(v.duration)&&v.duration)||e.durationSec||0,pos=(v&&v.currentTime)||0,fav=!!(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isVideoFavorite&&window.__NEXUS_HUB__.isVideoFavorite(e.id)),push=()=>{let cv=l.current,nf=!!(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.isVideoFavorite&&window.__NEXUS_HUB__.isVideoFavorite(e.id));FT({title:vn,artist:`NEXUS #1 Video`,album:`Saved Videos`,isPlaying:cv?!cv.paused:C,isFavorite:nf,durationSec:D>0?D:(cv&&Number.isFinite(cv.duration)&&cv.duration)||e.durationSec||0,positionSec:(cv&&cv.currentTime)||0,playbackRate:P||1,artworkDataUrl:MT(),isVideo:!0})};FT({title:vn,artist:`NEXUS #1 Video`,album:`Saved Videos`,isPlaying:C,isFavorite:fav,durationSec:dur,positionSec:pos,playbackRate:P||1,artworkDataUrl:MT(),isVideo:!0});let onPlay=()=>{l.current&&l.current.paused&&sn()},onPause=()=>{l.current&&!l.current.paused&&sn()},onSeekTo=s=>{if(l.current){l.current.currentTime=Math.max(0,s),E(l.current.currentTime),LT(D||(l.current&&l.current.duration)||0,l.current.currentTime,!l.current.paused,P||1)}},onFav=()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.toggleVideoFavorite&&(window.__NEXUS_HUB__.toggleVideoFavorite(e.id),push())},onStop=()=>{try{l.current&&(l.current.pause(),l.current.currentTime=0)}catch{}w(!1),E(0),zT()},onSleep=()=>{try{l.current&&!l.current.paused&&l.current.pause()}catch{}w(!1),E9({keepScreenOn:!1,preferHighRes:!0}),zT()};if(`mediaSession`in navigator){let b=(a,fn)=>{try{navigator.mediaSession.setActionHandler(a,fn)}catch{}};b(`play`,onPlay),b(`pause`,onPause),b(`previoustrack`,un),b(`nexttrack`,dn),b(`stop`,onStop),b(`seekto`,d=>{typeof d.seekTime==`number`&&onSeekTo(d.seekTime)}),b(`seekbackward`,d=>onSeekTo(((l.current&&l.current.currentTime)||0)-(d.seekOffset||10))),b(`seekforward`,d=>onSeekTo(((l.current&&l.current.currentTime)||0)+(d.seekOffset||10)))}let unsub=WT({onPlay,onPause,onPrev:un,onNext:dn,onFavorite:onFav,onSeekTo,onStop,onSystemSleep:onSleep}),__kb=window.__KURODECK_VIDEO_BRIDGE__,unSleep=__kb&&__kb.registerSystemSleepHandler?__kb.registerSystemSleepHandler(onSleep):null;return()=>{window.__NEXUS_CLOSE_VIDEO__=null,window.__NEXUS_VIDEO_PLAYER_CONTROLS__=null,unsub(),unSleep&&unSleep()}},[e,C,D,P]),';
  if (!html.includes(ueLifeOrig)) throw new Error('Missing uE lifecycle MediaNotification hook point');
  html = html.replace(ueLifeOrig, ueLifePatch);

  // 29. Auto-add phone songs on boot (requesting 1-tap runtime audio & notification permission cleanly on startup, never mid-playback)
  const bootScanOrig =
    'if(x9()){let t=await S9();if(e)return;let r=!!(l.displayOverOtherApps&&t.overlayGranted);if(t.allFilesGranted!==l.allFilesAccess||t.granted!==l.musicAndAudio||r!==l.displayOverOtherApps){let e={...l,musicAndAudio:t.granted||l.musicAndAudio,allFilesAccess:t.allFilesGranted||l.allFilesAccess,displayOverOtherApps:r};D(e),D5(e)}if(RT(r),t.granted||t.allFilesGranted){if(et(!0),C.length>0&&(await new Promise(e=>setTimeout(e,1400)),e))return;let t=await A9({includeVideos:!1});if(!e&&t){let e=n(t.entries,P),r=Array.from(new Set([...t.folders,...F])).sort(N7),i=e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`),a=r.join(`|`),o=!1;h(t=>t.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===i?t:(o=!0,e)),_(e=>e.join(`|`)===a?e:r),I=!0,(o||C.length===0)&&k5(t.entries,t.folders,`native`,t.rootName)}}}';
  const bootScanPatch =
    'if(x9()){let t=await S9();if(e)return;if(!t.granted&&!t.allFilesGranted){t=await C9(!1);if(e)return}try{let __mn=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.MediaNotification;__mn&&__mn.requestNotificationPermission&&await __mn.requestNotificationPermission()}catch{}if(e)return;let r=!!(l.displayOverOtherApps&&t.overlayGranted);if(t.allFilesGranted!==l.allFilesAccess||t.granted!==l.musicAndAudio||r!==l.displayOverOtherApps){let e={...l,musicAndAudio:t.granted||l.musicAndAudio,allFilesAccess:t.allFilesGranted||l.allFilesAccess,displayOverOtherApps:r};D(e),D5(e)}if(RT(r),t.granted||t.allFilesGranted){et(!0);let t=await A9({includeVideos:!1});if(!e&&t&&t.permissionGranted!==!1&&(t.entries.length>0||C.length===0)){let e=n(t.entries,P),r=Array.from(new Set([...t.folders,...F])).sort(N7),i=e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`),a=r.join(`|`),o=!1;h(t=>t.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===i?t:(o=!0,e)),_(e=>e.join(`|`)===a?e:r),I=!0,(o||C.length===0)&&k5(t.entries,t.folders,`native`,t.rootName)}}else{et(!1)}}';
  if (!html.includes(bootScanOrig)) throw new Error('Missing bootScan hook point');
  html = html.replace(bootScanOrig, bootScanPatch);

  // 30. Keep focus/visibility sync active on Android whenever permissions are granted (debounced so notification/focus changes never spam scans)
  const syncWatchOrig =
    '(0,L.useEffect)(()=>{if(!v||b||!E.realTimeSyncEnabled){xn(!1);return}let e=a9(v,()=>{$n()});xn(e.active);let t=setInterval(()=>{$n()},6e3),n=()=>void $n(),r=()=>{document.visibilityState===`visible`&&$n()};return window.addEventListener(`focus`,n),document.addEventListener(`visibilitychange`,r),()=>{e.disconnect(),xn(!1),clearInterval(t),window.removeEventListener(`focus`,n),document.removeEventListener(`visibilitychange`,r)}},[v,b,E.realTimeSyncEnabled,$n]);';
  const syncWatchPatch =
    '(0,L.useEffect)(()=>{if(x9()&&$e&&!v){let n=()=>void $n(),r=()=>{document.visibilityState===`visible`&&$n()};return window.addEventListener(`focus`,n),document.addEventListener(`visibilitychange`,r),()=>{window.removeEventListener(`focus`,n),document.removeEventListener(`visibilitychange`,r)}}if(!v||b||!E.realTimeSyncEnabled){xn(!1);return}let e=a9(v,()=>{$n()});xn(e.active);let t=setInterval(()=>{$n()},6e3),n=()=>void $n(),r=()=>{document.visibilityState===`visible`&&$n()};return window.addEventListener(`focus`,n),document.addEventListener(`visibilitychange`,r),()=>{e.disconnect(),xn(!1),clearInterval(t),window.removeEventListener(`focus`,n),document.removeEventListener(`visibilitychange`,r)}},[v,b,$e,E.realTimeSyncEnabled,$n]);';
  if (!html.includes(syncWatchOrig)) throw new Error('Missing syncWatch hook point');
  html = html.replace(syncWatchOrig, syncWatchPatch);

  // 31. Upgrade $n & rr (Rescan) to re-scan phone folders/positions/names, reconcile moved/renamed IDs cleanly, AND force full tag refresh!
  const rrOrig =
    'rr=(0,L.useCallback)(()=>{Zn.current.clear(),nt(e=>e+1),U(`Re-scanning all songs for original artwork & file dates...`)},[U])';
  const rrPatch =
    'rr=(0,L.useCallback)(async()=>{U(`Rescanning songs, tags, folders & filenames...`),C(!0);try{if(x9()){let pm=await S9();!pm.granted&&!pm.allFilesGranted&&(pm=await C9(!1)),pm&&(D(p=>{let nx={...p,musicAndAudio:pm.granted||p.musicAndAudio,allFilesAccess:pm.allFilesGranted||p.allFilesAccess};return D5(nx),nx}));let sc=await A9({includeVideos:!1});if(sc){let prev=Sn.current,nonNat=prev.filter(e=>!e.id.startsWith(`native:`)),prevNat=prev.filter(e=>e.id.startsWith(`native:`)),nextIds=new Set(sc.entries.map(e=>e.id)),prevIds=new Set(prevNat.map(e=>e.id)),removed=prevNat.filter(e=>!nextIds.has(e.id)),added=sc.entries.filter(e=>!prevIds.has(e.id)),remap=new Map,usedNew=new Set;for(let oldE of removed){let cand=added.find(ne=>!usedNew.has(ne.id)&&ne.size>0&&ne.size===oldE.size&&ne.lastModified===oldE.lastModified)||added.find(ne=>!usedNew.has(ne.id)&&ne.size>0&&ne.size===oldE.size)||added.find(ne=>!usedNew.has(ne.id)&&ne.name===oldE.name);if(cand){usedNew.add(cand.id),remap.set(oldE.id,cand.id);let om=We.current[oldE.id];if(om){let nm={...om,id:cand.id,folderPath:cand.folderPath,relativePath:cand.relativePath};let nxt={...We.current,[cand.id]:nm};delete nxt[oldE.id],We.current=nxt,await N5(nm),await P5(oldE.id),j(m=>{let cm={...m,[cand.id]:nm};return delete cm[oldE.id],cm})}}}if(remap.size>0){ae(q=>q.map(id=>remap.get(id)||id)),N(pls=>pls.map(pl=>{let ch=!1,tids=pl.trackIds.map(id=>{let r=remap.get(id);return r?(ch=!0,r):id});if(!ch)return pl;let npl={...pl,trackIds:tids};return I5(npl),npl})),Cn.current&&remap.has(Cn.current)&&(Cn.current=remap.get(Cn.current),oe(Cn.current))}let delIds=removed.filter(e=>!remap.has(e.id)).map(e=>e.id);delIds.length>0&&Qn(delIds);let merged=nonNat.length>0?[...sc.entries,...nonNat]:sc.entries;merged.sort((a,b)=>{let f=N7(a.folderPath,b.folderPath);return f===0?M7(a.name,b.name):f});let allFolders=Array.from(new Set([...sc.folders,...nonNat.map(e=>e.folderPath).filter(Boolean)])).sort(N7);h(merged),_(allFolders),et(!0),k5(sc.entries,sc.folders,`native`,sc.rootName)}}else if(v){await $n(v)}}catch{}finally{C(!1)}window.__NEXUS_FORCE_TAG_RESCAN__=!0,Zn.current.clear(),nt(e=>e+1)},[U,v,$n,Qn])';
  if (!html.includes(rrOrig)) throw new Error('Missing rr Rescan hook point');
  html = html.replace(rrOrig, rrPatch);

  // 32. Inside Zn hydration loop: when Rescan is active (window.__NEXUS_FORCE_TAG_RESCAN__), include all tracks & overwrite stale cached tags/art/dates with newly read values from disk!
  const hydFilterOrig =
    't=Vn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!t||(t.metaParserVersion??0)<4||tt>0&&(!t.duration||t.duration<=0||!t.hasCustomCover&&!t.coverBlob)}),n=Wn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!t||!t.coverBlob&&!t.hasCustomCover||!t.duration||t.duration<=0||!t.videoWidth||!t.videoHeight}),r=Hn.filter(e=>{var t;return!Zn.current.has(e.id)&&!((t=yt.current[e.id])!=null&&t.thumbnailUrl)});if(t.length===0&&n.length===0&&r.length===0)return;';
  const hydFilterPatch =
    't=Vn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!!window.__NEXUS_FORCE_TAG_RESCAN__||!t||(t.metaParserVersion??0)<4||tt>0&&(!t.duration||t.duration<=0||!t.hasCustomCover&&!t.coverBlob)}),n=Wn.filter(e=>{if(Zn.current.has(e.id))return!1;let t=We.current[e.id];return!t||!t.coverBlob&&!t.hasCustomCover||!t.duration||t.duration<=0||!t.videoWidth||!t.videoHeight}),r=Hn.filter(e=>{var t;return!Zn.current.has(e.id)&&!((t=yt.current[e.id])!=null&&t.thumbnailUrl)});if(t.length===0&&n.length===0&&r.length===0){if(window.__NEXUS_FORCE_TAG_RESCAN__){window.__NEXUS_FORCE_TAG_RESCAN__=!1;U(`Rescan complete — 0 audio files found in storage`)}return}';
  if (!html.includes(hydFilterOrig)) throw new Error('Missing hydration filter hook point');
  html = html.replace(hydFilterOrig, hydFilterPatch);

  const hydDurOrig =
    'let a=!(n!=null&&n.duration)||n.duration<=0,[o,m]=await Promise.all([pw(i),a?Q7(i):Promise.resolve(n.duration||0)]);';
  const hydDurPatch =
    'let __ft=!!window.__NEXUS_FORCE_TAG_RESCAN__,a=__ft||!(n!=null&&n.duration)||n.duration<=0,[o,m]=await Promise.all([pw(i),a?Q7(i):Promise.resolve(n.duration||0)]);';
  if (!html.includes(hydDurOrig)) throw new Error('Missing hydration duration hook point');
  html = html.replace(hydDurOrig, hydDurPatch);

  const hydMetaOrig =
    'let m=p>0?p:(n==null?void 0:n.duration)||0,h=n!=null&&n.hasCustomCover?n.coverBlob:f||(n==null?void 0:n.coverBlob);if(!h&&!(n!=null&&n.hasCustomCover)){let e=p9(i.get(t.folderPath)||[]);if(e){let t=await m9(e);t&&(h=t)}}if(e)return;let g=Ye.current[t.name],_=g&&g>0?g:n!=null&&n.originalFileDate&&n.originalFileDate>0?n.originalFileDate:t.lastModified>0?t.lastModified:(n==null?void 0:n.addedAt)||Date.now(),v=g&&g>0?g:n!=null&&n.originalFileDate&&n.originalFileDate>0?n.originalFileDate:t.lastModified>0&&(!(n!=null&&n.addedAt)||n.addedAt>t.lastModified+5e3)?t.lastModified:(n==null?void 0:n.addedAt)||_,y={...n,id:t.id,title:(n==null?void 0:n.title)||r||t.name.replace(/\\.[^.]+$/,``),artist:n!=null&&n.artist&&n.artist!==`<unknown>`?n.artist:s||`<unknown>`,album:(n==null?void 0:n.album)||c||t.folderPath.split(`/`).pop()||``,genre:n!=null&&n.genre?n.genre:l||``,year:(n==null?void 0:n.year)??u,lyrics:(n==null?void 0:n.lyrics)||d,duration:m,coverBlob:h,';
  const hydMetaPatch =
    'let __ft=!!window.__NEXUS_FORCE_TAG_RESCAN__,m=p>0?p:(n==null?void 0:n.duration)||0,h=n!=null&&n.hasCustomCover?n.coverBlob:f||(__ft?void 0:(n==null?void 0:n.coverBlob));if(!h&&!(n!=null&&n.hasCustomCover)){let e=p9(i.get(t.folderPath)||[]);if(e){let t=await m9(e);t&&(h=t)}}if(e)return;let g=Ye.current[t.name],_=g&&g>0?g:(!__ft&&n!=null&&n.originalFileDate&&n.originalFileDate>0)?n.originalFileDate:t.lastModified>0?t.lastModified:(n==null?void 0:n.addedAt)||Date.now(),v=g&&g>0?g:(!__ft&&n!=null&&n.originalFileDate&&n.originalFileDate>0)?n.originalFileDate:t.lastModified>0&&(__ft||!(n!=null&&n.addedAt)||n.addedAt>t.lastModified+5e3)?t.lastModified:(n==null?void 0:n.addedAt)||_,y={...n,id:t.id,title:__ft?(r||t.name.replace(/\\.[^.]+$/,``)):((n==null?void 0:n.title)||r||t.name.replace(/\\.[^.]+$/,``)),artist:__ft?(s||`<unknown>`):(n!=null&&n.artist&&n.artist!==`<unknown>`?n.artist:s||`<unknown>`),album:__ft?(c||t.folderPath.split(`/`).pop()||``):((n==null?void 0:n.album)||c||t.folderPath.split(`/`).pop()||``),genre:__ft?(l||``):(n!=null&&n.genre?n.genre:l||``),year:__ft?(u??(n==null?void 0:n.year)):((n==null?void 0:n.year)??u),lyrics:__ft?(d||(n==null?void 0:n.lyrics)):((n==null?void 0:n.lyrics)||d),duration:m,coverBlob:h,';
  if (!html.includes(hydMetaOrig)) throw new Error('Missing hydration metadata hook point');
  html = html.replace(hydMetaOrig, hydMetaPatch);

  // Clear __NEXUS_FORCE_TAG_RESCAN__ & show confirmation toast after audio loop completes
  const hydDoneOrig =
    'await new Promise(e=>setTimeout(e,20))}for(let t of r){';
  const hydDonePatch =
    'await new Promise(e=>setTimeout(e,20))}if(!e&&window.__NEXUS_FORCE_TAG_RESCAN__){window.__NEXUS_FORCE_TAG_RESCAN__=!1;U(`Rescanned ${t.length} song${t.length===1?``:`s`} — tags, folders & names updated`)}for(let t of r){';
  if (!html.includes(hydDoneOrig)) throw new Error('Missing hydration completion hook point');
  html = html.replace(hydDoneOrig, hydDonePatch);

  // Clarify Rescan labels in Settings & Permissions
  html = html.split('`Re-scan Original Art & Dates`').join('`Rescan Songs, Tags, Folders & Names`');
  html = html.split('`Extract embedded covers & restore file dates for all tracks`').join('`Scan phone storage & update changed tags, folder positions & filenames`');
  html = html.split('`Re-scan All Original Art & Song Dates`').join('`Rescan All Songs, Tags, Folders & Names`');

  // 33. Pass permissionGranted from InternalStorage.scanInternalStorage & harden background $n / focus sync so active playback tracks are NEVER wiped on transient focus/permission events
  const a9RetOrig =
    'folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`}';
  const a9RetPatch =
    'folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`,permissionGranted:e.permissionGranted!==!1}';
  if (!html.includes(a9RetOrig)) throw new Error('Missing A9 return hook point');
  html = html.replace(a9RetOrig, a9RetPatch);

  const bgSyncOrig =
    'if(!t&&x9()&&$e){Dn.current=!0,C(!0);try{let e=await A9({includeVideos:!1});if(e){let t=Sn.current,n=t.filter(e=>!e.id.startsWith(`native:`)),r=new Set(t.filter(e=>e.id.startsWith(`native:`)).map(e=>e.id)),i=new Set(e.entries.map(e=>e.id)),a=Array.from(r).filter(e=>!i.has(e)),o=n.length>0?[...e.entries,...n]:e.entries,s=n.map(e=>e.folderPath).filter(Boolean);h(o),_(Array.from(new Set([...e.folders,...s])).sort(N7)),k5(e.entries,e.folders,`native`,e.rootName),a.length>0&&(Qn(a),yn(e=>e+a.length))}}finally{Dn.current=!1,C(!1)}}';
  const bgSyncPatch =
    'if(!t&&x9()&&$e){let __now=Date.now();if(window.__NX_LAST_SYNC__&&__now-window.__NX_LAST_SYNC__<2e3)return;window.__NX_LAST_SYNC__=__now;Dn.current=!0,C(!0);try{let pm=await S9();if(!pm.granted&&!pm.allFilesGranted)return;let e=await A9({includeVideos:!1});if(e&&e.permissionGranted!==!1){let t=Sn.current,n=t.filter(e=>!e.id.startsWith(`native:`)),r=new Set(t.filter(e=>e.id.startsWith(`native:`)).map(e=>e.id));if(e.entries.length===0&&r.size>0)return;let i=new Set(e.entries.map(e=>e.id)),a=Array.from(r).filter(e=>!i.has(e)&&e!==Cn.current),o=n.length>0?[...e.entries,...n]:e.entries,s=n.map(e=>e.folderPath).filter(Boolean);h(o),_(Array.from(new Set([...e.folders,...s])).sort(N7)),k5(e.entries,e.folders,`native`,e.rootName),a.length>0&&(Qn(a),yn(e=>e+a.length))}}finally{Dn.current=!1,C(!1)}}';
  if (!html.includes(bgSyncOrig)) throw new Error('Missing $n background sync hook point');
  html = html.replace(bgSyncOrig, bgSyncPatch);

  const erPermOrig =
    'let e=await S9();!e.granted&&!e.allFilesGranted&&(Xe.current=!0,e=await C9(!0));';
  const erPermPatch =
    'let e=await S9();!e.granted&&!e.allFilesGranted&&(e=await C9(!1));';
  if (!html.includes(erPermOrig)) throw new Error('Missing er C9 hook point');
  html = html.replace(erPermOrig, erPermPatch);

  const focusScanOrig =
    '(Xe.current||$e)&&(e.granted||e.allFilesGranted)){Xe.current=!1;let e=await A9({includeVideos:!1});if(e){let t=Sn.current.filter(e=>!e.id.startsWith(`native:`)),n=[...e.entries,...t].sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),r=Array.from(new Set([...e.folders,...t.map(e=>e.folderPath).filter(Boolean)])).sort(N7);h(n),_(r),et(!0),k5(e.entries,e.folders,`native`,e.rootName)}}';
  const focusScanPatch =
    'Xe.current&&(e.granted||e.allFilesGranted)){Xe.current=!1;let e=await A9({includeVideos:!1});if(e&&e.permissionGranted!==!1&&(e.entries.length>0||!Sn.current.some(x=>x.id.startsWith(`native:`)))){let t=Sn.current.filter(e=>!e.id.startsWith(`native:`)),n=[...e.entries,...t].sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),r=Array.from(new Set([...e.folders,...t.map(e=>e.folderPath).filter(Boolean)])).sort(N7);h(n),_(r),et(!0),k5(e.entries,e.folders,`native`,e.rootName)}}';
  if (!html.includes(focusScanOrig)) throw new Error('Missing focusScan hook point');
  html = html.replace(focusScanOrig, focusScanPatch);

  // 34. Prevent NowPlaying accidental collapse from tiny downward touch jitter or scrollable lyrics/queue areas
  const sheetSwipeOrig =
    'to=(e,t,n)=>{if(!Kn||rn||Qn)return;let r=n;r!=null&&r.closest(`[data-sheet-no-drag="true"], button, input, .steady-drag`)||(Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null),Ei.current=0,Oi.current={active:!0,startX:e,startY:t,startTime:performance.now(),axis:`none`})},no=(e,t)=>{let n=Oi.current;if(!n.active)return;let r=e-n.startX,i=t-n.startY;if(n.axis===`none`){if(Math.abs(i)<5&&Math.abs(r)<5)return;if(i>5&&i>Math.abs(r)*.95)n.axis=`y`;else{n.axis=`x`,n.active=!1;return}}n.axis===`y`&&(Ei.current=Math.max(0,i),Di.current===null&&(Di.current=requestAnimationFrame(()=>{Di.current=null,eo(Ei.current,!1)})))},ro=()=>{let e=Oi.current;Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null);let t=Ei.current;if(Ei.current=0,!e.active){Kn&&eo(0,!0);return}e.active=!1;let n=t/Math.max(1,performance.now()-e.startTime);e.axis===`y`&&(t>76||n>.35)?qn(!1):eo(0,!0)}';
  const sheetSwipePatch =
    'to=(e,t,n)=>{if(!Kn||rn||Qn)return;let r=n instanceof Element?n:null;if(r&&r.closest(`[data-sheet-no-drag="true"], button, input, [role="slider"], .steady-drag`))return;for(let el=r;el&&el!==wi.current;el=el.parentElement){if(el.scrollHeight>el.clientHeight+4){let ov=getComputedStyle(el).overflowY;if((ov===`auto`||ov===`scroll`)&&el.scrollTop>2)return}}Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null),Ei.current=0,Oi.current={active:!0,startX:e,startY:t,startTime:performance.now(),axis:`none`}},no=(e,t)=>{let n=Oi.current;if(!n.active)return;let r=e-n.startX,i=t-n.startY;if(n.axis===`none`){if(Math.abs(i)<14&&Math.abs(r)<14)return;if(i>14&&i>Math.abs(r)*1.15)n.axis=`y`;else{n.axis=`x`,n.active=!1;return}}n.axis===`y`&&(Ei.current=Math.max(0,i),Di.current===null&&(Di.current=requestAnimationFrame(()=>{Di.current=null,eo(Ei.current,!1)})))},ro=()=>{let e=Oi.current;Di.current!==null&&(cancelAnimationFrame(Di.current),Di.current=null);let t=Ei.current;if(Ei.current=0,!e.active){Kn&&eo(0,!0);return}e.active=!1;let n=t/Math.max(1,performance.now()-e.startTime);e.axis===`y`&&(t>120||t>44&&n>.48)?qn(!1):eo(0,!0)}';
  if (!html.includes(sheetSwipeOrig)) throw new Error('Missing sheetSwipe hook point');
  html = html.replace(sheetSwipeOrig, sheetSwipePatch);

  // 35. Remove the Audio settings card from Player Settings, Now Playing bar, Now Playing 3-dot menu, and the gE modal
  const settingsAudioBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),dr(`main`),lr(!0)},className:`flex w-full items-center justify-between gap-3 rounded-xl border border-violet-500/35 bg-violet-500/10 px-3.5 py-3 text-left hover:bg-violet-500/15`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-0 items-center gap-3`,children:[(0,$.jsx)(Ht,{className:`h-4 w-4 shrink-0 text-violet-400`}),(0,$.jsxs)(`div`,{className:`min-w-0`,children:[(0,$.jsx)(`p`,{className:`text-sm font-medium text-white`,children:`Audio`}),(0,$.jsxs)(`p`,{className:`truncate text-[11px] text-zinc-400`,children:[`Speed & pitch, Focus Level `,wt.audioFocusLevel,`, Gapless, Fade, Decoder, Equalizer`]})]})]}),(0,$.jsx)(Oe,{className:`h-4 w-4 shrink-0 text-violet-300`})]}),';
  if (!html.includes(settingsAudioBtnOrig)) throw new Error('Missing Player Settings Audio card hook');
  html = html.replace(settingsAudioBtnOrig, '');

  const menuAudioBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),dr(`main`),lr(!0)},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ht,{className:`h-4 w-4 text-violet-400`}),(0,$.jsx)(`span`,{children:`Audio & Equalizer`})]}),';
  if (!html.includes(menuAudioBtnOrig)) throw new Error('Missing NowPlaying menu Audio & Equalizer hook');
  html = html.replace(menuAudioBtnOrig, '');

  const npAudioIconOrig =
    ',(0,$.jsx)(`button`,{type:`button`,onClick:()=>{dr(`main`),lr(!0)},"aria-label":`Audio & Equalizer`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(Ht,{className:`h-4.5 w-4.5`})})';
  if (!html.includes(npAudioIconOrig)) throw new Error('Missing NowPlaying header Audio & Equalizer icon hook');
  html = html.replace(npAudioIconOrig, '');

  const geModalOrig =
    ',(0,$.jsx)(gE,{open:cr,initialSubView:ur,settings:wt,onUpdateSettings:e=>Mt==null?void 0:Mt(e),onClose:()=>lr(!1),onShowToast:Nt})';
  if (!html.includes(geModalOrig)) throw new Error('Missing gE AudioSettings modal render hook');
  html = html.replace(geModalOrig, '');

  // 36. Delete all Audio blockers (audio focus competition, 1s focus_pause, mute/zero-volume auto-pause, fades, gapless cutoff, WebAudio EQ) and default repeat to 'all' for indefinite playback
  const acDefaultsOrig =
    'AC={playbackSpeed:1,pitchSemitones:0,preservePitch:!0,audioFocusLevel:4,gaplessPlayback:!0,fadeInEnabled:!0,fadeInMs:4e3,fadeOutEnabled:!0,fadeOutMs:4e3,decoder:`system`,equalizerToUse:`builtin`,equalizer:kC,disallowPlayAtZeroVolume:!0,pauseWhenMuted:!0,resumeWhenUnmuted:!0}';
  const acDefaultsPatch =
    'AC={playbackSpeed:1,pitchSemitones:0,preservePitch:!0,audioFocusLevel:1,gaplessPlayback:!1,fadeInEnabled:!1,fadeInMs:0,fadeOutEnabled:!1,fadeOutMs:0,decoder:`system`,equalizerToUse:`builtin`,equalizer:kC,disallowPlayAtZeroVolume:!1,pauseWhenMuted:!1,resumeWhenUnmuted:!1}';
  if (!html.includes(acDefaultsOrig)) throw new Error('Missing AC defaults hook');
  html = html.replace(acDefaultsOrig, acDefaultsPatch);

  const ncOrig = 'function NC(){try{';
  const ncPatch = 'function NC(){try{localStorage.removeItem(jC)}catch{}return AC;try{';
  if (!html.includes(ncOrig)) throw new Error('Missing NC() loader hook');
  html = html.replace(ncOrig, ncPatch);

  const zcOrig = 'function zC(e,t){var n;if(!e)return;';
  const zcPatch = 'function zC(e,t){return;var n;if(!e)return;';
  if (!html.includes(zcOrig)) throw new Error('Missing zC() WebAudio EQ hook');
  html = html.replace(zcOrig, zcPatch);

  const btOrig =
    'async function BT(e,t){let n=kT();if(n!=null&&n.setAudioFocusConfig)try{await n.setAudioFocusConfig({level:e,isPlaying:t})}catch{}}';
  const btPatch =
    'async function BT(e,t){let n=kT();if(n!=null&&n.setAudioFocusConfig)try{await n.setAudioFocusConfig({level:0,isPlaying:!1})}catch{}}';
  if (!html.includes(btOrig)) throw new Error('Missing BT() audio focus hook');
  html = html.replace(btOrig, btPatch);

  const wtFocusOrig =
    'case`focus_pause`:var i;(i=e.onFocusPause)==null||i.call(e);break;case`focus_regain`:var a;(a=e.onFocusRegain)==null||a.call(e);break;case`focus_duck`:var o;(o=e.onFocusDuck)==null||o.call(e,!0);break;case`focus_unduck`:var s;(s=e.onFocusDuck)==null||s.call(e,!1)';
  const wtFocusPatch =
    'case`system_sleep`:var __ss;(__ss=e.onSystemSleep)==null||__ss.call(e);break;case`focus_pause`:case`focus_regain`:case`focus_duck`:case`focus_unduck`:break';
  if (!html.includes(wtFocusOrig)) throw new Error('Missing WT focus action hook');
  html = html.replace(wtFocusOrig, wtFocusPatch);

  const ydFocusOrig =
    'onFocusPause:()=>{P.current&&!P.current.paused&&(Oe.current=!0,yr({immediate:!0}))},onFocusRegain:()=>{var e;Oe.current&&we.current.audioFocusLevel>=4&&(e=P.current)!=null&&e.paused&&Cn.current&&(Oe.current=!1,vr())},onFocusDuck:e=>{Ee.current=e,P.current&&!Ae.current&&(P.current.volume=hr())}});return()=>{n()}}';
  const ydFocusPatch =
    'onFocusPause:()=>{},onFocusRegain:()=>{},onFocusDuck:()=>{},onSystemSleep:()=>{mr(),De.current=!1,Oe.current=!1,P.current&&!P.current.paused&&(P.current.pause(),P.current.volume=hr()),Pe.current&&!Pe.current.paused&&Pe.current.pause(),Ve.current.playMode===`always`&&Ve.current.enabled&&(Re({...Ve.current,enabled:!1}),q5({...Ve.current,enabled:!1})),B(!1),zT()}});let __kb=window.__KURODECK_VIDEO_BRIDGE__,__unSleep=__kb&&__kb.registerSystemSleepHandler?__kb.registerSystemSleepHandler(()=>{mr(),De.current=!1,Oe.current=!1,P.current&&!P.current.paused&&(P.current.pause(),P.current.volume=hr()),Pe.current&&!Pe.current.paused&&Pe.current.pause(),Ve.current.playMode===`always`&&Ve.current.enabled&&(Re({...Ve.current,enabled:!1}),q5({...Ve.current,enabled:!1})),B(!1),zT()}):null;return()=>{n(),__unSleep&&__unSleep()}}';
  if (!html.includes(ydFocusOrig)) throw new Error('Missing yD focus listener hook');
  html = html.replace(ydFocusOrig, ydFocusPatch);

  const sysVolOrig =
    '(0,L.useEffect)(()=>{if(!x9())return;let e=!0;VT().then(t=>{e&&t.available&&(Te.current=t.isMuted)});let t=UT(t=>{if(!e)return;Te.current=t.isMuted;let n=ve.current<=.001||t.isMuted,r=P.current;n?we.current.pauseWhenMuted&&r&&!r.paused&&(De.current=!0,yr({immediate:!0})):we.current.resumeWhenUnmuted&&De.current&&r&&r.paused&&Cn.current&&(De.current=!1,vr())});return()=>{e=!1,t()}},[yr,vr]);';
  const sysVolPatch = '(0,L.useEffect)(()=>{Te.current=!1},[]);';
  if (!html.includes(sysVolOrig)) throw new Error('Missing systemVolume mute-pause hook');
  html = html.replace(sysVolOrig, sysVolPatch);

  const repeatInitOrig = '[fe,pe]=(0,L.useState)(!1),[me,he]=(0,L.useState)(`off`),';
  const repeatInitPatch = '[fe,pe]=(0,L.useState)(!1),[me,he]=(0,L.useState)(`all`),';
  if (!html.includes(repeatInitOrig)) throw new Error('Missing repeat default state hook');
  html = html.replace(repeatInitOrig, repeatInitPatch);

  const hrDuckOrig = 'hr=(0,L.useCallback)(()=>{let e=Math.min(1,Math.max(0,ve.current));return Ee.current?e*.25:e},[])';
  const hrDuckPatch = 'hr=(0,L.useCallback)(()=>Math.min(1,Math.max(0,ve.current)),[])';
  if (!html.includes(hrDuckOrig)) throw new Error('Missing hr ducking hook');
  html = html.replace(hrDuckOrig, hrDuckPatch);

  const grOrig = 'gr=(0,L.useCallback)(()=>ve.current<=.001||Te.current,[])';
  const grPatch = 'gr=(0,L.useCallback)(()=>!1,[])';
  if (!html.includes(grOrig)) throw new Error('Missing gr() zero-volume guard hook');
  html = html.replace(grOrig, grPatch);

  // 37. Never request keepScreenOn anywhere in E9 so the phone obeys natural OS display timeout
  const e9Orig = 'async function E9(e){let t=!!(e!=null&&e.keepScreenOn),n=(e==null?void 0:e.preferHighRes)??!0,';
  const e9Patch = 'async function E9(e){let t=!1,n=(e==null?void 0:e.preferHighRes)??!0,';
  if (!html.includes(e9Orig)) throw new Error('Missing E9 keepScreenOn hook');
  html = html.replace(e9Orig, e9Patch);

  // 38. Lift mobile Primary workspaces nav bar (Audio, PDFs, Files, Wallpapers) & mobile floating bars above Android/browser navigation buttons
  const navOrig =
    '!d&&(0,$.jsx)(`nav`,{"aria-label":`Primary workspaces`,className:`relative z-30 grid h-14 shrink-0 grid-cols-4 border-t border-zinc-800/80';
  const navPatch =
    '!d&&(0,$.jsx)(`nav`,{"aria-label":`Primary workspaces`,className:`relative z-30 grid nexus-bottom-nav shrink-0 grid-cols-4 border-t border-zinc-800/80';
  if (!html.includes(navOrig)) throw new Error('Missing Primary workspaces nav hook');
  html = html.replace(navOrig, navPatch);

  for (const [bOrig, bPatch] of [
    ['pointer-events-none fixed inset-x-0 bottom-16 z-30 px-3', 'pointer-events-none fixed inset-x-0 nexus-above-nav z-30 px-3'],
    ['fixed inset-x-0 z-30 ${rn?`bottom-5 left-60 px-6`:`bottom-16 px-3`}', 'fixed inset-x-0 z-30 ${rn?`bottom-5 left-60 px-6`:`nexus-above-nav px-3`}'],
    ['fixed inset-x-0 z-30 ${ee?`bottom-6 left-60 px-6`:`bottom-16 px-3`}', 'fixed inset-x-0 z-30 ${ee?`bottom-6 left-60 px-6`:`nexus-above-nav px-3`}'],
    ['playing in background audio mode`,className:`fixed bottom-16 right-4 left-4 z-50', 'playing in background audio mode`,className:`fixed nexus-above-nav right-4 left-4 z-50'],
  ]) {
    if (!html.includes(bOrig)) throw new Error(`Missing mobile bottom bar hook: ${bOrig}`);
    html = html.replace(bOrig, bPatch);
  }

  // 39. Remove Saved Links button from Settings and Links tab / card from PDF Reader
  const settingsSavedLinksOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{sr(!1),pr(!0)},className:`flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-zinc-100 hover:bg-zinc-900`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-3`,children:[(0,$.jsx)(at,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Saved Links`})]}),a.length>0&&(0,$.jsx)(`span`,{className:`font-mono text-xs text-zinc-400`,children:a.length})]}),';
  if (!html.includes(settingsSavedLinksOrig)) throw new Error('Missing Settings Saved Links hook');
  html = html.replace(settingsSavedLinksOrig, '');

  const pdfLinksTabOrig =
    ',{id:`links`,label:`Links${s.length>0?` (${s.length})`:``}`,icon:(0,$.jsx)(at,{className:`h-3.5 w-3.5`})}';
  if (!html.includes(pdfLinksTabOrig)) throw new Error('Missing PDF Links tab hook');
  html = html.replace(pdfLinksTabOrig, '');

  const pdfSavedLinksCardOrig =
    ',(0,$.jsxs)(`div`,{className:`rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-3`,children:[(0,$.jsxs)(`div`,{className:`flex items-center justify-between gap-2`,children:[(0,$.jsxs)(`span`,{className:`flex items-center gap-1.5 text-xs font-medium text-zinc-300`,children:[(0,$.jsx)(at,{className:`h-3.5 w-3.5 text-[#5ea3ff]`}),(0,$.jsxs)(`span`,{children:[`Saved Links for this PDF (`,i.length,`)`]})]}),s&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{a(),s()},className:`text-xs font-medium text-[#5ea3ff] hover:underline`,children:`Manage Links`})]}),i.length>0&&(0,$.jsx)(`div`,{className:`mt-2 space-y-1`,children:i.slice(0,3).map(e=>(0,$.jsxs)(`a`,{href:e.url,target:`_blank`,rel:`noopener noreferrer`,className:`block truncate font-mono text-[11px] text-cyan-300 hover:underline`,children:[e.title,` → `,e.url]},e.id))})]})';
  if (!html.includes(pdfSavedLinksCardOrig)) throw new Error('Missing PDF metadata Saved Links card hook');
  html = html.replace(pdfSavedLinksCardOrig, '');

  // 40. Remove all Queue UI (top tab, carousel slide, pick-mode action, mini-player button, NowPlaying tabs/buttons/modal, and song context menu actions)
  const topQueueTabOrig = ',{id:`queue`,label:`Queue`}';
  if (!html.includes(topQueueTabOrig)) throw new Error('Missing top Queue tab hook');
  html = html.replace(topQueueTabOrig, '');

  const queueSlideStart =
    ',(0,$.jsx)(`div`,{className:`steady-scroll h-full w-full shrink-0 overflow-y-auto ${aa?rn?`pb-28`:`pb-24`:`pb-6`}`,children:Math.abs(qi-9)<=1&&';
  const qsIdx = html.indexOf(queueSlideStart);
  if (qsIdx === -1) throw new Error('Missing DE Queue slide start hook');
  const queueSlideEndMarker = '`${e}-${t}`)})})]})})';
  const qsEndIdx = html.indexOf(queueSlideEndMarker, qsIdx);
  if (qsEndIdx === -1) throw new Error('Missing DE Queue slide end hook');
  html = html.slice(0, qsIdx) + html.slice(qsEndIdx + queueSlideEndMarker.length);

  const pickQueueBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,disabled:Ea.length===0,onClick:()=>{let e=Ea.map(e=>e.id);if(e.length!==0){if(xe)xe(e);else for(let t of e)be(t,!1);Ca.exitPickMode()}},className:`flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(st,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Queue`})]}),';
  if (!html.includes(pickQueueBtnOrig)) throw new Error('Missing pick-mode Queue button hook');
  html = html.replace(pickQueueBtnOrig, '');

  const miniQueueBtnOrig =
    ',(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Gr(`queue`),qn(!0)},"aria-label":`Open playing queue`,title:`Playing Queue`,className:`flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:Z.mutedText},children:(0,$.jsx)(st,{className:`h-4 w-4`})})';
  if (!html.includes(miniQueueBtnOrig)) throw new Error('Missing mini-player Queue button hook');
  html = html.replace(miniQueueBtnOrig, '');

  const npDesktopQueueTabOrig =
    ',(0,$.jsxs)(`button`,{type:`button`,onClick:()=>Gr(`queue`),className:`border-b-2 py-3.5 text-sm font-semibold tabular-nums transition-colors ${Wr===`queue`?``:`border-transparent opacity-65 hover:opacity-100`}`,style:Wr===`queue`?{borderColor:X.accentLight,color:Z.text}:{color:Z.mutedText},children:[`Queue (`,l.length,`)`]})';
  if (!html.includes(npDesktopQueueTabOrig)) throw new Error('Missing NowPlaying desktop Queue tab hook');
  html = html.replace(npDesktopQueueTabOrig, '');

  const npQueueClearOrig =
    ':l.length>0?(0,$.jsx)(`button`,{type:`button`,onClick:we,className:`rounded-lg px-2.5 py-1 text-xs font-medium opacity-75 hover:bg-black/15 hover:text-red-400 hover:opacity-100`,children:`Clear`}):null';
  if (!html.includes(npQueueClearOrig)) throw new Error('Missing NowPlaying Queue Clear button hook');
  html = html.replace(npQueueClearOrig, ':null');

  const npQueueBodyStart =
    ':l.length===0?(0,$.jsxs)(`div`,{className:`flex h-full flex-col items-center justify-center py-10 text-center`,children:[(0,$.jsx)(st,{className:`mb-3 h-10 w-10 opacity-40`}),(0,$.jsx)(`p`,{className:`text-sm font-medium opacity-75`,children:`Queue is empty`})]}):';
  const nqbIdx = html.indexOf(npQueueBodyStart);
  if (nqbIdx === -1) throw new Error('Missing NowPlaying Queue body start hook');
  const npQueueBodyEndMarker = '`pc-q-${e}-${t}`)})})';
  const nqbEndIdx = html.indexOf(npQueueBodyEndMarker, nqbIdx);
  if (nqbEndIdx === -1) throw new Error('Missing NowPlaying Queue body end hook');
  html = html.slice(0, nqbIdx) + ':null' + html.slice(nqbEndIdx + npQueueBodyEndMarker.length);

  const coverQueueBtnOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||hr(!0)},"aria-label":`Playing queue`,title:`Queue`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(st,{className:`h-6 w-6 drop-shadow`})})';
  if (!html.includes(coverQueueBtnOrig)) throw new Error('Missing Cover Player Queue button hook');
  html = html.replace(coverQueueBtnOrig, '(0,$.jsx)(`span`,{})');

  const cardQueueTextOrig =
    ':(0,$.jsxs)(`span`,{className:`font-mono text-[11px]`,style:{color:Z.mutedText},children:[`Queue · `,l.length,` tracks`]})';
  if (!html.includes(cardQueueTextOrig)) throw new Error('Missing Card Player Queue count hook');
  html = html.replace(cardQueueTextOrig, ':null');

  const cardQueueBtnOrig =
    ',(0,$.jsx)(`button`,{type:`button`,onClick:()=>hr(!0),"aria-label":`Playing queue`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(st,{className:`h-4.5 w-4.5`})})';
  if (!html.includes(cardQueueBtnOrig)) throw new Error('Missing Card Player Queue button hook');
  html = html.replace(cardQueueBtnOrig, '');

  const menuPlayNextOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{be(Ln.id,!0),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Tt,{className:`h-4 w-4 text-violet-400`}),(0,$.jsx)(`span`,{children:`Play next`})]}),';
  if (!html.includes(menuPlayNextOrig)) throw new Error('Missing context menu Play next hook');
  html = html.replace(menuPlayNextOrig, '');

  const menuAddQueueOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{be(Ln.id,!1),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(st,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Add to queue`})]}),';
  if (!html.includes(menuAddQueueOrig)) throw new Error('Missing context menu Add to queue hook');
  html = html.replace(menuAddQueueOrig, '');

  const mrQueueModalStart =
    ',mr&&(0,$.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4`,onClick:()=>hr(!1)';
  const mrIdx = html.indexOf(mrQueueModalStart);
  if (mrIdx === -1) throw new Error('Missing Playing Queue modal start hook');
  const mrQueueModalEndMarker = '`npq-${e}-${t}`)})})]})})';
  const mrEndIdx = html.indexOf(mrQueueModalEndMarker, mrIdx);
  if (mrEndIdx === -1) throw new Error('Missing Playing Queue modal end hook');
  html = html.slice(0, mrIdx) + html.slice(mrEndIdx + mrQueueModalEndMarker.length);

  // 41. Add emerald 2x2 Grid View toggle to PDFs & Files headers + attach semantic grid container classes
  const feHeaderGridOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:w,"aria-label":`Internal storage access`';
  const feHeaderGridPatch =
    '(0,$.jsx)(`span`,{className:`inline-flex shrink-0`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountGridViewButton&&window.__NEXUS_HUB__.mountGridViewButton(el,`box`)}}),' +
    feHeaderGridOrig;
  if (!html.includes(feHeaderGridOrig)) throw new Error('Missing FE header Grid View hook');
  html = html.replace(feHeaderGridOrig, feHeaderGridPatch);

  const edHeaderGridOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>ye(!0),"aria-label":`New folder`';
  const edHeaderGridPatch =
    '(0,$.jsx)(`span`,{className:`inline-flex shrink-0`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountGridViewButton&&window.__NEXUS_HUB__.mountGridViewButton(el,`box`)}}),' +
    edHeaderGridOrig;
  if (!html.includes(edHeaderGridOrig)) throw new Error('Missing eD header Grid View hook');
  html = html.replace(edHeaderGridOrig, edHeaderGridPatch);

  for (const [orig, patched] of [
    [
      'className:rn?`grid grid-cols-1 gap-3 p-4 xl:grid-cols-2`:`space-y-0.5 px-1 py-1.5`,children:na.map(',
      'className:rn?`nexus-grid-videos grid grid-cols-1 gap-3 p-4 xl:grid-cols-2`:`nexus-grid-videos space-y-0.5 px-1 py-1.5`,children:na.map(',
    ],
    [
      'className:`divide-y divide-zinc-900`,children:ra.map(e=>mo(e,ia))',
      'className:`nexus-grid-tracks divide-y divide-zinc-900`,children:ra.map(e=>mo(e,ia))',
    ],
    [
      'className:`divide-y divide-zinc-900/90`,children:ra.length===0?',
      'className:`nexus-grid-tracks divide-y divide-zinc-900/90`,children:ra.length===0?',
    ],
    [
      'className:`divide-y divide-white/[0.06]`,children:ra.map(e=>mo(e,ia))',
      'className:`nexus-grid-tracks divide-y divide-white/[0.06]`,children:ra.map(e=>mo(e,ia))',
    ],
    [
      'className:`divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/10 bg-black/25`,children:Vi.map(',
      'className:`nexus-grid-tracks divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/10 bg-black/25`,children:Vi.map(',
    ],
    [
      'className:`divide-y divide-white/5`,children:Bi.map(({entry:e})=>mo(e,Wi,!0))',
      'className:`nexus-grid-tracks divide-y divide-white/5`,children:Bi.map(({entry:e})=>mo(e,Wi,!0))',
    ],
    [
      'className:rn?`grid grid-cols-2 gap-2.5 px-2 py-3 xl:grid-cols-3`:`py-1`,children:$i.subfolders.map(',
      'className:rn?`nexus-grid-folders grid grid-cols-2 gap-2.5 px-2 py-3 xl:grid-cols-3`:`nexus-grid-folders py-1`,children:$i.subfolders.map(',
    ],
    [
      'className:`divide-y divide-zinc-900/80 border-t border-zinc-900/70`,children:$i.directSongs.map(',
      'className:`nexus-grid-tracks divide-y divide-zinc-900/80 border-t border-zinc-900/70`,children:$i.directSongs.map(',
    ],
    [
      'className:rn?`mx-auto grid max-w-6xl xl:max-w-7xl grid-cols-2 gap-3 p-6 xl:grid-cols-3`:`mx-auto max-w-3xl divide-y divide-zinc-900/80`,children:ea.map(',
      'className:rn?`nexus-grid-cards mx-auto grid max-w-6xl xl:max-w-7xl grid-cols-2 gap-3 p-6 xl:grid-cols-3`:`nexus-grid-cards mx-auto max-w-3xl divide-y divide-zinc-900/80`,children:ea.map(',
    ],
    [
      'className:rn?`mx-auto grid max-w-6xl xl:max-w-7xl grid-cols-2 gap-3 p-6 xl:grid-cols-3`:`mx-auto max-w-3xl divide-y divide-zinc-900/80`,children:ta.map(',
      'className:rn?`nexus-grid-cards mx-auto grid max-w-6xl xl:max-w-7xl grid-cols-2 gap-3 p-6 xl:grid-cols-3`:`nexus-grid-cards mx-auto max-w-3xl divide-y divide-zinc-900/80`,children:ta.map(',
    ],
    [
      'className:`divide-y divide-zinc-900 ${ee?`mx-auto max-w-6xl xl:max-w-7xl`:`mx-auto max-w-4xl`}`,children:de.map(',
      'className:`nexus-grid-pdfs divide-y divide-zinc-900 ${ee?`mx-auto max-w-6xl xl:max-w-7xl`:`mx-auto max-w-4xl`}`,children:de.map(',
    ],
    [
      '(0,$.jsxs)(`div`,{className:`divide-y divide-zinc-900`,children:[$e.map(',
      '(0,$.jsxs)(`div`,{className:`nexus-grid-files divide-y divide-zinc-900`,children:[$e.map(',
    ],
    [
      'at?at.map(e=>{let t=!!B[`${z}:${e.key}`];return(0,$.jsxs)(`div`,{className:`divide-y divide-zinc-900`,',
      'at?at.map(e=>{let t=!!B[`${z}:${e.key}`];return(0,$.jsxs)(`div`,{className:`nexus-grid-files-group divide-y divide-zinc-900`,',
    ],
  ]) {
    if (!html.includes(orig)) throw new Error(`Missing grid container hook: ${orig.slice(0, 72)}`);
    html = html.replace(orig, patched);
  }

  fs.writeFileSync(outputHtmlPath, html, 'utf8');
  console.log(
    `Built ${outputHtmlPath} (${(html.length / 1024 / 1024).toFixed(2)} MB)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
