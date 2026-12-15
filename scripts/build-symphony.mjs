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
    'ci=si?pt:null;(0,L.useEffect)(()=>{window.__KURODECK_VIDEO_BRIDGE__=Object.assign(window.__KURODECK_VIDEO_BRIDGE__||{},{getFFmpeg:sS,workerFs:X9.WORKERFS,getFile:m9});window.__NEXUS_AUDIO_PLAYER_CONTROLS__={togglePlayPause:Pr,pauseAudio:()=>yr({immediate:!0}),prevTrack:wr,nextTrack:Cr,getPlaybackInfo:()=>({currentTrackId:z,isPlaying:ce,title:Ar,artist:jr}),seekDelta:d=>{let el=P.current;if(el)Fr(Math.max(0,Math.min((Number.isFinite(el.duration)?el.duration:ue||Nr||0)||999999,(el.currentTime||0)+d)))},adjustVolume:d=>Ir((ve.current||0)+d),toggleMute:()=>{if(ve.current>.01){window.__NX_PREV_VOL__=ve.current,Ir(0)}else Ir(window.__NX_PREV_VOL__||.95)},openSearch:()=>{let nh=window.__NEXUS_HUB__;nh&&nh.openSection&&nh.openSection(`history`)}};return()=>{delete window.__NEXUS_AUDIO_PLAYER_CONTROLS__}},[Pr,yr,wr,Cr,Fr,Ir,ue,Nr,z,ce,Ar,jr]);(0,L.useEffect)(()=>{let __nh=window.__NEXUS_HUB__;__nh&&__nh.syncAppState&&__nh.syncAppState({allEntries:m,audioEntries:Vn,videoEntries:Wn,pdfEntries:Hn,folders:g,trackMetaMap:Kn,videoMetaMap:qn,pdfStates:ht,playlists:te,gestureLockEnabled:gn,lockSensitiveFolders:en.lockSensitiveFolders,lockedFolderPaths:en.lockedFolderPaths,isSecurityUnlocked:_n,activeWorkspace:f,wallpaperActive:si,setWorkspace:p,playAudioTrack:(e,t)=>void xr(e,t),toggleSongFavorite:e=>void Dr(e),openPdf:zn,togglePdfStar:e=>{let t=Hn.find(t=>t.id===e);vt(n=>{let r=n[e],i={...r,id:e,starred:!(r!=null&&r.starred),lastOpenedAt:(r==null?void 0:r.lastOpenedAt)||0,addedAt:(r==null?void 0:r.addedAt)||(t==null?void 0:t.lastModified)||Date.now(),currentPage:(r==null?void 0:r.currentPage)||1,totalPages:(r==null?void 0:r.totalPages)||0,zoom:(r==null?void 0:r.zoom)||1};return Y5(i),{...n,[e]:i}})},createPlaylist:e=>{let t={id:`pl:${Date.now()}`,name:e,trackIds:[],createdAt:Date.now()};I5(t),N(e=>[...e,t])},createPlaylistWithTracks:(e,t)=>{let n={id:`pl:${Date.now()}`,name:e,trackIds:Array.from(new Set(t)),createdAt:Date.now()};I5(n),N(e=>[...e,n]),U(`Created "${e}" with ${n.trackIds.length} track(s)`)},addTrackToPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e||n.trackIds.includes(t))return n;let r={...n,trackIds:[...n.trackIds,t]};return I5(r),r}))},removeTrackFromPlaylist:(e,t)=>{N(n=>n.map(n=>{if(n.id!==e)return n;let r={...n,trackIds:n.trackIds.filter(e=>e!==t)};return I5(r),r}))},deletePlaylist:e=>{L5(e),N(t=>t.filter(t=>t.id!==e))},clearRecentlyPlayed:()=>{let e=[];j(t=>{let n={...t};for(let[r,i]of Object.entries(t))if(i.lastPlayedAt>0){let t={...i,lastPlayedAt:0};n[r]=t,e.push(t)}return n});for(let t of e)N5(t);U(`Cleared playback history`)},openGestureSecurity:K,requestUnlockFolder:(e,t,n)=>G(e,t,n),toggleFolderSensitive:Rn,lockNow:W,openPermissions:()=>k(!0),uploadToFolder:qr,createFolder:Kr,getVideoFile:e=>m9(e),injectAndOpenEntry:e=>{if(!e)return;h(p=>p.some(x=>x.id===e.id)?p:[e,...p]);if(e.category===`pdf`){zn(e),p(`pdf`);return}if(e.category===`audio`){setTimeout(()=>{void xr(e.id,[e.id,...Vn.map(a=>a.id)]),p(`audio`)},60)}},onExportStandaloneHtml:()=>void Bn(),openFolderPicker:ar,showToast:U})},[m,Vn,Wn,Hn,g,Kn,qn,ht,te,gn,en,_n,f,si]);return(0,$.jsxs)(`div`,{className:`relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`,';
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

  // 17c. Always show numeric play-count badge on EE song/audiobook rows whenever playCount > 0 + resume timestamp when paused mid-track
  const eeRowRightOrig =
    '):(0,$.jsxs)($.Fragment,{children:[(t.addedAt>0||e.lastModified>0)&&(0,$.jsx)(`p`,{className:`font-mono text-[11px] font-medium tabular-nums`,style:{color:s},children:H7(t.addedAt||e.lastModified)}),(0,$.jsx)(`p`,{className:`font-mono text-[11px] text-zinc-300/85 tabular-nums`,children:t.duration>0?n9(t.duration):e.extension.toUpperCase()})]})';
  const eeRowRightPatch =
    '):(0,$.jsxs)($.Fragment,{children:[t.playCount>0?(0,$.jsx)(`span`,{className:`mb-0.5 inline-flex min-w-[24px] items-center justify-center rounded-md border border-white/20 bg-white/15 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white`,title:`Played ${t.playCount} times`,children:t.playCount}):(t.addedAt>0||e.lastModified>0)&&(0,$.jsx)(`p`,{className:`font-mono text-[11px] font-medium tabular-nums`,style:{color:s},children:H7(t.addedAt||e.lastModified)}),(0,$.jsx)(`p`,{className:`font-mono text-[11px] text-zinc-300/85 tabular-nums`,children:!t.completed&&(t.resumePositionSec||0)>=2?`${n9(t.resumePositionSec)}${t.duration>0?` / `+n9(t.duration):``}`:t.duration>0?n9(t.duration):e.extension.toUpperCase()})]})';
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

  // 24. Add 1-tap Rescan button in top header beside Search & Settings (no AI or Grid View buttons)
  const topHeaderBtnsOrig =
    '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,';
  const topHeaderBtnsPatch =
    '(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountHeaderClock&&window.__NEXUS_HUB__.mountHeaderClock(el)},onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},"aria-label":`Open Clock and Music Alarms`,title:`Clock & Music Alarms`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/10`}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{lt&&lt()},"aria-label":`Rescan phone songs, tags, folders and names`,title:`Rescan Songs, Tags & Folders`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0 ${C||w?`animate-spin`:``}`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8`}),(0,$.jsx)(`path`,{d:`M21 3v5h-5`})]}),(0,$.jsx)(`span`,{className:`hidden sm:inline`,children:C||w?`Scanning`:`Rescan`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,';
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
    'if(x9()){let t=await S9();if(e)return;if(!t.granted&&!t.allFilesGranted){t=await C9(!1);if(e)return}try{let __mn=window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.MediaNotification;__mn&&__mn.requestNotificationPermission&&await __mn.requestNotificationPermission()}catch{}if(e)return;window.__NEXUS_ALL_FILES_GRANTED__=!!t.allFilesGranted;try{window.dispatchEvent(new CustomEvent(`nexus:perms-updated`))}catch{}let r=!!(l.displayOverOtherApps&&t.overlayGranted);if(!!t.allFilesGranted!==l.allFilesAccess||!!t.granted!==l.musicAndAudio||r!==l.displayOverOtherApps){let e={...l,musicAndAudio:!!t.granted,photosAndVideos:!!(t.granted||t.allFilesGranted),allFilesAccess:!!t.allFilesGranted,displayOverOtherApps:r};D(e),D5(e)}if(RT(r),t.granted||t.allFilesGranted){et(!0);let t=await A9({includeVideos:!1});if(!e&&t&&t.permissionGranted!==!1&&(t.entries.length>0||C.length===0)){let e=n(t.entries,P),r=Array.from(new Set([...t.folders,...F])).sort(N7),i=e.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`),a=r.join(`|`),o=!1;h(t=>t.map(e=>`${e.id}:${e.size}:${e.lastModified}`).join(`|`)===i?t:(o=!0,e)),_(e=>e.join(`|`)===a?e:r),I=!0,(o||C.length===0)&&k5(t.entries,t.folders,`native`,t.rootName)}}else{et(!1)}}';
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
    'rr=(0,L.useCallback)(async()=>{U(`Rescanning songs, tags, folders & filenames...`),C(!0);try{if(x9()){let pm=await S9();!pm.granted&&!pm.allFilesGranted&&(pm=await C9(!1)),pm&&(window.__NEXUS_ALL_FILES_GRANTED__=!!pm.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`)),D(p=>{let nx={...p,musicAndAudio:!!pm.granted,photosAndVideos:!!(pm.granted||pm.allFilesGranted),allFilesAccess:!!pm.allFilesGranted};return D5(nx),nx}));let sc=await A9({includeVideos:!1});if(sc){let prev=Sn.current,nonNat=prev.filter(e=>!e.id.startsWith(`native:`)),prevNat=prev.filter(e=>e.id.startsWith(`native:`)),nextIds=new Set(sc.entries.map(e=>e.id)),prevIds=new Set(prevNat.map(e=>e.id)),removed=prevNat.filter(e=>!nextIds.has(e.id)),added=sc.entries.filter(e=>!prevIds.has(e.id)),remap=new Map,usedNew=new Set;for(let oldE of removed){let cand=added.find(ne=>!usedNew.has(ne.id)&&ne.size>0&&ne.size===oldE.size&&ne.lastModified===oldE.lastModified)||added.find(ne=>!usedNew.has(ne.id)&&ne.size>0&&ne.size===oldE.size)||added.find(ne=>!usedNew.has(ne.id)&&ne.name===oldE.name);if(cand){usedNew.add(cand.id),remap.set(oldE.id,cand.id);let om=We.current[oldE.id];if(om){let nm={...om,id:cand.id,folderPath:cand.folderPath,relativePath:cand.relativePath};let nxt={...We.current,[cand.id]:nm};delete nxt[oldE.id],We.current=nxt,await N5(nm),await P5(oldE.id),j(m=>{let cm={...m,[cand.id]:nm};return delete cm[oldE.id],cm})}}}if(remap.size>0){ae(q=>q.map(id=>remap.get(id)||id)),N(pls=>pls.map(pl=>{let ch=!1,tids=pl.trackIds.map(id=>{let r=remap.get(id);return r?(ch=!0,r):id});if(!ch)return pl;let npl={...pl,trackIds:tids};return I5(npl),npl})),Cn.current&&remap.has(Cn.current)&&(Cn.current=remap.get(Cn.current),oe(Cn.current))}let delIds=removed.filter(e=>!remap.has(e.id)).map(e=>e.id);delIds.length>0&&Qn(delIds);let merged=nonNat.length>0?[...sc.entries,...nonNat]:sc.entries;merged.sort((a,b)=>{let f=N7(a.folderPath,b.folderPath);return f===0?M7(a.name,b.name):f});let allFolders=Array.from(new Set([...sc.folders,...nonNat.map(e=>e.folderPath).filter(Boolean)])).sort(N7);h(merged),_(allFolders),et(!0),k5(sc.entries,sc.folders,`native`,sc.rootName)}}else if(v){await $n(v)}}catch{}finally{C(!1)}window.__NEXUS_FORCE_TAG_RESCAN__=!0,Zn.current.clear(),nt(e=>e+1)},[U,v,$n,Qn])';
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
    'case`system_sleep`:case`focus_pause`:case`focus_regain`:case`focus_duck`:case`focus_unduck`:break';
  if (!html.includes(wtFocusOrig)) throw new Error('Missing WT focus action hook');
  html = html.replace(wtFocusOrig, wtFocusPatch);

  const ydFocusOrig =
    'onFocusPause:()=>{P.current&&!P.current.paused&&(Oe.current=!0,yr({immediate:!0}))},onFocusRegain:()=>{var e;Oe.current&&we.current.audioFocusLevel>=4&&(e=P.current)!=null&&e.paused&&Cn.current&&(Oe.current=!1,vr())},onFocusDuck:e=>{Ee.current=e,P.current&&!Ae.current&&(P.current.volume=hr())}});return()=>{n()}}';
  const ydFocusPatch =
    'onFocusPause:()=>{},onFocusRegain:()=>{},onFocusDuck:()=>{},onSystemSleep:()=>{}});return()=>{n()}}';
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



  // 42. Persist uploaded PC files (Electron native disk URLs for large videos + IndexedDB fallback + startup progress merge)
  const d9PushOrig =
    'u=await u9(e),d=u===e?e:new File([u],e.name,{type:u.type||e.type,lastModified:e.lastModified});i.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,category:e9(e.name,u.type||e.type),extension:$7(e.name),file:d}),o.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,blob:u})';
  const d9PushPatch =
    '__dk=(typeof window<`u`&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.getLocalMediaUrlForFile)?window.__NEXUS_DESKTOP__.getLocalMediaUrlForFile(e):null,u=await u9(e),d=u===e?e:new File([u],e.name,{type:u.type||e.type,lastModified:e.lastModified}),__nUrl=__dk&&__dk.nativeUrl||void 0,__nPath=__dk&&__dk.nativePath||void 0;i.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,category:e9(e.name,u.type||e.type),extension:$7(e.name),file:d,nativeUrl:__nUrl,nativePath:__nPath}),o.push({id:l,name:e.name,relativePath:c,folderPath:s,size:e.size,lastModified:e.lastModified,mimeType:u.type||e.type,blob:(__nUrl&&u===e)?null:u,nativeUrl:__nUrl,nativePath:__nPath})';
  if (!html.includes(d9PushOrig)) throw new Error('Missing d9 upload persistence hook');
  html = html.replace(d9PushOrig, d9PushPatch);

  const f9RestoreOrig =
    'function f9(e){let t=new Set,n=[];for(let r of e)if(r&&r.name&&r.blob)try{if(r.folderPath){let e=r.folderPath.split(`/`).filter(Boolean),n=``;for(let r of e)n=n?`${n}/${r}`:r,t.add(n)}let e=r.blob instanceof File&&r.blob.name===r.name?r.blob:new File([r.blob],r.name,{type:r.mimeType||(r.blob instanceof Blob?r.blob.type:``),lastModified:r.lastModified});n.push({id:r.id,name:r.name,relativePath:r.relativePath||r.name,folderPath:r.folderPath||``,size:r.size||e.size,lastModified:r.lastModified||Date.now(),mimeType:r.mimeType||e.type,category:e9(r.name,r.mimeType||e.type),extension:$7(r.name),file:e})}catch{}';
  const f9RestorePatch =
    'function f9(e){let t=new Set,n=[];for(let r of e)if(r&&r.name&&(r.blob||r.nativeUrl||r.nativePath))try{if(r.folderPath){let e=r.folderPath.split(`/`).filter(Boolean),n=``;for(let r of e)n=n?`${n}/${r}`:r,t.add(n)}let e=r.blob?(r.blob instanceof File&&r.blob.name===r.name?r.blob:new File([r.blob],r.name,{type:r.mimeType||(r.blob instanceof Blob?r.blob.type:``),lastModified:r.lastModified})):null,__m=r.mimeType||(e?e.type:`application/octet-stream`),__rUrl=(r.nativePath&&typeof window<`u`&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.resolveNativeUrl)?(window.__NEXUS_DESKTOP__.resolveNativeUrl(r.nativePath)||r.nativeUrl):r.nativeUrl;n.push({id:r.id,name:r.name,relativePath:r.relativePath||r.name,folderPath:r.folderPath||``,size:r.size||(e?e.size:0),lastModified:r.lastModified||Date.now(),mimeType:__m,category:e9(r.name,__m),extension:$7(r.name),file:e||void 0,nativeUrl:__rUrl||void 0,nativePath:r.nativePath||void 0})}catch{}';
  if (!html.includes(f9RestoreOrig)) throw new Error('Missing f9 restore hook');
  html = html.replace(f9RestoreOrig, f9RestorePatch);

  const bootHydrateOrig = 'We.current=E,j(E),ct(O),vt(k),wt(A),It(ee);';
  const bootHydratePatch =
    'window.__NEXUS_HUB__&&window.__NEXUS_HUB__.hydrateTrackMetaMap&&window.__NEXUS_HUB__.hydrateTrackMetaMap(E),We.current=E,j(E),ct(O),vt(k),wt(A),It(ee);';
  if (!html.includes(bootHydrateOrig)) throw new Error('Missing bootHydrate hook');
  html = html.replace(bootHydrateOrig, bootHydratePatch);

  // 43. Save & restore exact minutes & seconds across sessions for ALL audio tracks (songs + audiobooks) AND ALL videos
  const bootResumeAudio1Orig =
    'let n=P.current,r=We.current[t.id],i=(r==null?void 0:r.duration)||0,a=!!(r!=null&&r.isAudiobook),o=a&&!(r!=null&&r.completed)&&((r==null?void 0:r.resumePositionSec)||0)>2?r.resumePositionSec:0;';
  const bootResumeAudio1Patch =
    'let n=P.current,r=We.current[t.id],i=(r==null?void 0:r.duration)||0,a=!!(r!=null&&r.isAudiobook),__sv=Math.max(!(r!=null&&r.completed)?((r==null?void 0:r.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(t.id,i,`audio:`+t.name+`:`+t.size))||0),o=__sv>=2&&(i<=0||__sv<i-2.5)?__sv:0;';
  if (!html.includes(bootResumeAudio1Orig)) throw new Error('Missing bootResumeAudio1 hook');
  html = html.replace(bootResumeAudio1Orig, bootResumeAudio1Patch);

  const bootResumeAudio2Orig =
    'let i=We.current[t.id],a=(i==null?void 0:i.duration)||0,o=i!=null&&i.isAudiobook&&!(i!=null&&i.completed)&&((i==null?void 0:i.resumePositionSec)||0)>2?i.resumePositionSec:0;';
  const bootResumeAudio2Patch =
    'let i=We.current[t.id],a=(i==null?void 0:i.duration)||0,__sv=Math.max(!(i!=null&&i.completed)?((i==null?void 0:i.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(t.id,a,`audio:`+t.name+`:`+t.size))||0),o=__sv>=2&&(a<=0||__sv<a-2.5)?__sv:0;';
  if (!html.includes(bootResumeAudio2Orig)) throw new Error('Missing bootResumeAudio2 hook');
  html = html.replace(bootResumeAudio2Orig, bootResumeAudio2Patch);

  const frSaveOrig =
    'fr=(0,L.useCallback)((e,t,n,r=!1)=>{if(!e)return;let i=We.current[e];if(!(i!=null&&i.isAudiobook))return;let a=n>0?n:(i==null?void 0:i.duration)||0,o=r||a>0&&t>=a-4,s=o?0:Math.max(0,Math.floor(t)),c=!!o,l=Ge.current.find(t=>t.id===e),u={...i,id:e,title:(i==null?void 0:i.title)||(l==null?void 0:l.name.replace(/\\.[^.]+$/,``))||`Audiobook`,artist:(i==null?void 0:i.artist)||`<unknown>`,album:(i==null?void 0:i.album)||(l==null?void 0:l.folderPath.split(`/`).pop())||``,genre:(i==null?void 0:i.genre)||``,duration:a,playCount:(i==null?void 0:i.playCount)||0,lastPlayedAt:(i==null?void 0:i.lastPlayedAt)||Date.now(),addedAt:(i==null?void 0:i.addedAt)||(l==null?void 0:l.lastModified)||Date.now(),isFavorite:(i==null?void 0:i.isFavorite)||!1,resumePositionSec:s,completed:c,bookmarks:i==null?void 0:i.bookmarks};We.current={...We.current,[e]:u},j(t=>({...t,[e]:u})),N5(u)},[])';
  const frSavePatch =
    'fr=(0,L.useCallback)((e,t,n,r=!1)=>{if(!e)return;let i=We.current[e],a=n>0?n:(i==null?void 0:i.duration)||0,o=r||a>6&&t>=a-2.5,s=o?0:Math.max(0,Math.round(t*10)/10),c=!!o,l=Ge.current.find(t=>t.id===e);if(!o&&s<1&&(i==null?void 0:i.resumePositionSec)>=2&&!(i!=null&&i.completed))return;let __alt=l?`audio:`+l.name+`:`+l.size:void 0;window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveMediaProgress&&window.__NEXUS_HUB__.saveMediaProgress(e,`audio`,t,a,c,__alt);let u={...i,id:e,title:(i==null?void 0:i.title)||(l==null?void 0:l.name.replace(/\\.[^.]+$/,``))||`Track`,artist:(i==null?void 0:i.artist)||`<unknown>`,album:(i==null?void 0:i.album)||(l==null?void 0:l.folderPath.split(`/`).pop())||``,genre:(i==null?void 0:i.genre)||``,duration:a,playCount:(i==null?void 0:i.playCount)||0,lastPlayedAt:(i==null?void 0:i.lastPlayedAt)||Date.now(),addedAt:(i==null?void 0:i.addedAt)||(l==null?void 0:l.lastModified)||Date.now(),isFavorite:(i==null?void 0:i.isFavorite)||!1,resumePositionSec:s,completed:c,bookmarks:i==null?void 0:i.bookmarks};We.current={...We.current,[e]:u},j(t=>({...t,[e]:u})),N5(u)},[])';
  if (!html.includes(frSaveOrig)) throw new Error('Missing fr save hook');
  html = html.replace(frSaveOrig, frSavePatch);

  const xrResumeOrig =
    'n!=null&&n.restart?y=0:typeof(n==null?void 0:n.startAtSec)==`number`?y=Math.max(0,n.startAtSec):v&&!(g!=null&&g.completed)&&((g==null?void 0:g.resumePositionSec)||0)>5&&(_<=0||((g==null?void 0:g.resumePositionSec)||0)<_-5)&&(y=g.resumePositionSec)';
  const xrResumePatch =
    'n!=null&&n.restart?(y=0,window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearMediaProgress&&window.__NEXUS_HUB__.clearMediaProgress(e,`audio:`+a.name+`:`+a.size)):typeof(n==null?void 0:n.startAtSec)==`number`?y=Math.max(0,n.startAtSec):(()=>{let __sv=Math.max(!(g!=null&&g.completed)?((g==null?void 0:g.resumePositionSec)||0):0,(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e,_,`audio:`+a.name+`:`+a.size))||0);__sv>=2&&(_<=0||__sv<_-2.5)&&(y=__sv)})()';
  if (!html.includes(xrResumeOrig)) throw new Error('Missing xr resume hook');
  html = html.replace(xrResumeOrig, xrResumePatch);

  const audioThrottleOrig = 'a&&r-Je.current>=3e3&&(Je.current=r,fr(a,n,i))';
  const audioThrottlePatch = 'a&&r-Je.current>=1e3&&(Je.current=r,fr(a,n,i))';
  if (!html.includes(audioThrottleOrig)) throw new Error('Missing audio throttle hook');
  html = html.replace(audioThrottleOrig, audioThrottlePatch);

  const audioListenersOrig =
    'return e.addEventListener(`timeupdate`,t),e.addEventListener(`loadedmetadata`,n),e.addEventListener(`durationchange`,n),e.addEventListener(`play`,r),e.addEventListener(`pause`,i),e.addEventListener(`ended`,a),e.addEventListener(`error`,o),()=>{e.removeEventListener(`timeupdate`,t),e.removeEventListener(`loadedmetadata`,n),e.removeEventListener(`durationchange`,n),e.removeEventListener(`play`,r),e.removeEventListener(`pause`,i),e.removeEventListener(`ended`,a),e.removeEventListener(`error`,o)}';
  const audioListenersPatch =
    'let __flushAudio=()=>{if(Cn.current){let __d=Number.isFinite(e.duration)?e.duration:0;fr(Cn.current,e.currentTime||0,__d)}},__visAudio=()=>{document.visibilityState===`hidden`&&__flushAudio()};return e.addEventListener(`timeupdate`,t),e.addEventListener(`loadedmetadata`,n),e.addEventListener(`durationchange`,n),e.addEventListener(`play`,r),e.addEventListener(`pause`,i),e.addEventListener(`seeked`,__flushAudio),e.addEventListener(`ended`,a),e.addEventListener(`error`,o),window.addEventListener(`pagehide`,__flushAudio),window.addEventListener(`beforeunload`,__flushAudio),window.addEventListener(`nexus:flush-progress`,__flushAudio),document.addEventListener(`visibilitychange`,__visAudio),()=>{__flushAudio(),e.removeEventListener(`timeupdate`,t),e.removeEventListener(`loadedmetadata`,n),e.removeEventListener(`durationchange`,n),e.removeEventListener(`play`,r),e.removeEventListener(`pause`,i),e.removeEventListener(`seeked`,__flushAudio),e.removeEventListener(`ended`,a),e.removeEventListener(`error`,o),window.removeEventListener(`pagehide`,__flushAudio),window.removeEventListener(`beforeunload`,__flushAudio),window.removeEventListener(`nexus:flush-progress`,__flushAudio),document.removeEventListener(`visibilitychange`,__visAudio)}';
  if (!html.includes(audioListenersOrig)) throw new Error('Missing audio listeners hook');
  html = html.replace(audioListenersOrig, audioListenersPatch);

  const menuResetProgOrig =
    '!!Y(Ln).isAudiobook&&((Y(Ln).resumePositionSec||0)>0||Y(Ln).completed)&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{M(Ln.id),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-orange-300 hover:bg-zinc-800`,children:[(0,$.jsx)(At,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Reset audiobook progress`})]})';
  const menuResetProgPatch =
    '((Y(Ln).resumePositionSec||0)>=2||Y(Ln).completed)&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{M(Ln.id),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearMediaProgress&&window.__NEXUS_HUB__.clearMediaProgress(Ln.id,`audio:`+Ln.name+`:`+Ln.size),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-orange-300 hover:bg-zinc-800`,children:[(0,$.jsx)(At,{className:`h-4 w-4`}),(0,$.jsx)(`span`,{children:`Reset saved progress`})]})';
  if (!html.includes(menuResetProgOrig)) throw new Error('Missing menu reset progress hook');
  html = html.replace(menuResetProgOrig, menuResetProgPatch);

  const resetFnOrig =
    'resumePositionSec:0,completed:!1,bookmarks:t==null?void 0:t.bookmarks};await N5(r),j(t=>({...t,[e]:r})),z===e&&P.current&&(P.current.currentTime=0,V(0)),U(`Reset audiobook progress`)';
  const resetFnPatch =
    'resumePositionSec:0,completed:!1,bookmarks:t==null?void 0:t.bookmarks};window.__NEXUS_HUB__&&window.__NEXUS_HUB__.clearMediaProgress&&window.__NEXUS_HUB__.clearMediaProgress(e),await N5(r),j(t=>({...t,[e]:r})),z===e&&P.current&&(P.current.currentTime=0,V(0)),U(`Reset saved progress`)';
  if (!html.includes(resetFnOrig)) throw new Error('Missing resetFn hook');
  html = html.replace(resetFnOrig, resetFnPatch);

  // VideoPlayer uE: save exact minutes/seconds & resume automatically on open
  const ueRefsOrig = 'b=(0,L.useRef)(null),[x,S]=(0,L.useState)(null)';
  const ueRefsPatch =
    'b=(0,L.useRef)(null),nxVidSavedRef=(0,L.useRef)(null),nxVidLastSaveRef=(0,L.useRef)(0),nxVidCurTimeRef=(0,L.useRef)(0),nxVidCurDurRef=(0,L.useRef)(0),[x,S]=(0,L.useState)(null)';
  if (!html.includes(ueRefsOrig)) throw new Error('Missing uE refs hook');
  html = html.replace(ueRefsOrig, ueRefsPatch);

  const ueBootOrig =
    '[Ft,It]=(0,L.useState)(()=>({w:typeof window<`u`?window.innerWidth:1280,h:typeof window<`u`?window.innerHeight:720}));';
  const ueBootPatch =
    '[Ft,It]=(0,L.useState)(()=>({w:typeof window<`u`?window.innerWidth:1280,h:typeof window<`u`?window.innerHeight:720}));let nxSaveVidPos=(done)=>{try{if(!e)return;let v=l.current,ct=(v&&Number.isFinite(v.currentTime)&&v.currentTime>0)?v.currentTime:nxVidCurTimeRef.current,dur=(v&&Number.isFinite(v.duration)&&v.duration>0)?v.duration:(nxVidCurDurRef.current>0?nxVidCurDurRef.current:(e.durationSec||0));if(done||(ct>=2)){window.__NEXUS_HUB__&&window.__NEXUS_HUB__.saveMediaProgress&&window.__NEXUS_HUB__.saveMediaProgress(e.id,`video`,ct,dur,!!done,`video:`+e.name+`:`+e.size)}}catch{}};(0,L.useEffect)(()=>{if(!e){nxVidSavedRef.current=null,nxVidCurTimeRef.current=0,nxVidCurDurRef.current=0;return}let sv=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec)?window.__NEXUS_HUB__.getSavedResumeSec(e.id,e.durationSec||0,`video:`+e.name+`:`+e.size):0;nxVidSavedRef.current=sv>=2?sv:null,nxVidLastSaveRef.current=0,nxVidCurTimeRef.current=0,nxVidCurDurRef.current=e.durationSec||0;let flush=()=>nxSaveVidPos(!1),onVis=()=>{document.visibilityState===`hidden`&&flush()};return window.addEventListener(`pagehide`,flush),window.addEventListener(`beforeunload`,flush),window.addEventListener(`nexus:flush-progress`,flush),document.addEventListener(`visibilitychange`,onVis),()=>{flush(),window.removeEventListener(`pagehide`,flush),window.removeEventListener(`beforeunload`,flush),window.removeEventListener(`nexus:flush-progress`,flush),document.removeEventListener(`visibilitychange`,onVis)}},[e]);';
  if (!html.includes(ueBootOrig)) throw new Error('Missing uE boot hook');
  html = html.replace(ueBootOrig, ueBootPatch);

  const ueMetaOrig =
    'onLoadedMetadata:ev=>{let t=ev.currentTarget;O(Number.isFinite(t.duration)?t.duration:0),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P;';
  const ueMetaPatch =
    'onLoadedMetadata:ev=>{let t=ev.currentTarget,__dur=Number.isFinite(t.duration)?t.duration:0;nxVidCurDurRef.current=__dur,O(__dur),Pe({w:t.videoWidth||0,h:t.videoHeight||0}),ke(!1),je(null),t.playbackRate=P;if(nxVidSavedRef.current!==null&&nxVidSavedRef.current>=2&&__dur>3&&nxVidSavedRef.current<__dur-2.5){try{t.currentTime=nxVidSavedRef.current,nxVidCurTimeRef.current=nxVidSavedRef.current,E(nxVidSavedRef.current),nxVidSavedRef.current=null}catch{}}';
  if (!html.includes(ueMetaOrig)) throw new Error('Missing uE onLoadedMetadata resume hook');
  html = html.replace(ueMetaOrig, ueMetaPatch);

  const ueCanPlayOrig = 'onCanPlay:()=>{ke(!1),je(null)}';
  const ueCanPlayPatch =
    'onCanPlay:()=>{ke(!1),je(null);let __v=l.current;if(__v&&nxVidSavedRef.current!==null&&nxVidSavedRef.current>=2&&Number.isFinite(__v.duration)&&__v.duration>3&&nxVidSavedRef.current<__v.duration-2.5){try{__v.currentTime=nxVidSavedRef.current,nxVidCurTimeRef.current=nxVidSavedRef.current,E(nxVidSavedRef.current),nxVidSavedRef.current=null}catch{}}}';
  if (!html.includes(ueCanPlayOrig)) throw new Error('Missing uE onCanPlay resume hook');
  html = html.replace(ueCanPlayOrig, ueCanPlayPatch);

  const ueTimeSaveOrig =
    'window.__NEXUS_HUB__.recordVideoHistory(e,ev.currentTarget.currentTime||0,ev.currentTarget.duration||D||0)},';
  const ueTimeSavePatch =
    'window.__NEXUS_HUB__.recordVideoHistory(e,ev.currentTarget.currentTime||0,ev.currentTarget.duration||D||0);let __ct=ev.currentTarget.currentTime||0;nxVidCurTimeRef.current=__ct,Number.isFinite(ev.currentTarget.duration)&&ev.currentTarget.duration>0&&(nxVidCurDurRef.current=ev.currentTarget.duration),performance.now()-nxVidLastSaveRef.current>=1e3&&(nxVidLastSaveRef.current=performance.now(),nxSaveVidPos(!1))},onSeeked:()=>{let __v=l.current;__v&&(nxVidCurTimeRef.current=__v.currentTime||0),nxSaveVidPos(!1)},';
  if (!html.includes(ueTimeSaveOrig)) throw new Error('Missing uE onTimeUpdate save hook');
  html = html.replace(ueTimeSaveOrig, ueTimeSavePatch);

  const uePauseOrig = 'onPause:()=>w(!1)';
  const uePausePatch =
    'onPause:()=>{w(!1);let __v=l.current;__v&&(nxVidCurTimeRef.current=__v.currentTime||0),nxSaveVidPos(!1)}';
  if (!html.includes(uePauseOrig)) throw new Error('Missing uE onPause save hook');
  html = html.replace(uePauseOrig, uePausePatch);

  const ueEndedOrig = 'onEnded:()=>{oe||(t.length>1&&r?dn():(w(!1),V(!0)))}';
  const ueEndedPatch = 'onEnded:()=>{nxVidCurTimeRef.current=0,nxSaveVidPos(!0),oe||(t.length>1&&r?dn():(w(!1),V(!0)))}';
  if (!html.includes(ueEndedOrig)) throw new Error('Missing uE onEnded hook');
  html = html.replace(ueEndedOrig, ueEndedPatch);

  const deVideoSubOrig = 'c=o&&s?`${o} | ${s}`:s||o||`${e.extension.toUpperCase()} · ${t9(e.size)}`;';
  const deVideoSubPatch =
    '__nxVr=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e.id,(r&&r.duration)||e.durationSec||0,`video:`+e.name+`:`+e.size))||0,c=[o,s,__nxVr>=2?`Left ${n9(__nxVr)}`:``].filter(Boolean).join(` | `)||`${e.extension.toUpperCase()} · ${t9(e.size)}`;';
  if (!html.includes(deVideoSubOrig)) throw new Error('Missing DE video subtitle resume hook');
  html = html.replace(deVideoSubOrig, deVideoSubPatch);

  // 44. Normalize embedded cover artwork (max 1080px JPEG/PNG <=768KB) & cleanly strip stacked ID3v2/ID3v1 tags when writing MP3s
  const dwResizeOrig =
    'async function Dw(e,t=2048){let n=/^image\\/(jpeg|jpg|png|gif|bmp)$/i.test(e.type||``);if(e.size<=6291456&&n)return{bytes:new Uint8Array(await e.arrayBuffer()),mime:e.type===`image/jpg`?`image/jpeg`:e.type||`image/jpeg`};';
  const dwResizePatch =
    'async function Dw(e,t=1080){let __cap=Math.min(t||1080,1080),n=/^image\\/(jpeg|jpg|png)$/i.test(e.type||``);if(e.size<=786432&&n)return{bytes:new Uint8Array(await e.arrayBuffer()),mime:e.type===`image/jpg`?`image/jpeg`:e.type||`image/jpeg`};t=__cap;';
  if (!html.includes(dwResizeOrig)) throw new Error('Missing Dw resize hook');
  html = html.replace(dwResizeOrig, dwResizePatch);

  const bwStripOrig =
    'function bw(e,t,n,r){let i=new Uint8Array(e),a=0,o={};if(i.length>=10&&i[0]===73&&i[1]===68&&i[2]===51){let e=WC(i[6],i[7],i[8],i[9]);a=Math.min(i.length,10+e),o=ew(i)}let s=yw(o,t,n,r),c=i.subarray(a),l=new Uint8Array(s.length+c.length);return l.set(s,0),l.set(c,s.length),l}';
  const bwStripPatch =
    'function bw(e,t,n,r){let i=new Uint8Array(e),a=0,o={};while(i.length>=a+10&&i[a]===73&&i[a+1]===68&&i[a+2]===51){if(a===0)o=ew(i);let sz=WC(i[a+6],i[a+7],i[a+8],i[a+9]),ft=(i[a+5]&16)?10:0;a=Math.min(i.length,a+10+sz+ft)}let end=i.length;if(end-a>=128&&i[end-128]===84&&i[end-127]===65&&i[end-126]===71)end-=128;let s=yw(o,t,n,r),c=i.subarray(a,end),l=new Uint8Array(s.length+c.length);return l.set(s,0),l.set(c,s.length),l}';
  if (!html.includes(bwStripOrig)) throw new Error('Missing bw ID3 strip hook');
  html = html.replace(bwStripOrig, bwStripPatch);

  // 45. Upgrade A9 (scan ALL phone files including other/phone-videos), Wn (keep Saved Videos clean), L9 (pass tag metadata & MediaStore feedback), plus IndexedDB fallback updater & File Ops bridge
  const a9ScanOrig =
    'let e=await t.scanInternalStorage({includeVideos:n});return{entries:e.files.map(e=>({id:`native:${e.relativePath}`,name:e.name,relativePath:e.relativePath,folderPath:e.folderPath,size:e.size,lastModified:e.lastModified,mimeType:e.mimeType||``,category:e9(e.name,e.mimeType||``),extension:$7(e.name),nativePath:e.absolutePath,nativeUrl:T.convertFileSrc(e.absolutePath),videoWidth:typeof e.videoWidth==`number`&&e.videoWidth>0?e.videoWidth:void 0,videoHeight:typeof e.videoHeight==`number`&&e.videoHeight>0?e.videoHeight:void 0,durationSec:typeof e.durationSec==`number`&&e.durationSec>0?e.durationSec:void 0,is4k:typeof e.is4k==`boolean`?e.is4k:void 0})).filter(e=>n||e.category!==`video`).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`,permissionGranted:e.permissionGranted!==!1}';
  const a9ScanPatch =
    'let e=await t.scanInternalStorage({includeVideos:n,includeAllFiles:!0});window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted;try{window.dispatchEvent(new CustomEvent(`nexus:perms-updated`))}catch{}return{entries:e.files.map(e=>({id:`native:${e.relativePath}`,name:e.name,relativePath:e.relativePath,folderPath:e.folderPath,size:e.size,lastModified:e.lastModified,mimeType:e.mimeType||``,category:e9(e.name,e.mimeType||``),extension:$7(e.name),nativePath:e.absolutePath,nativeUrl:T.convertFileSrc(e.absolutePath),filesManagerOnly:!!e.filesManagerOnly,videoWidth:typeof e.videoWidth==`number`&&e.videoWidth>0?e.videoWidth:void 0,videoHeight:typeof e.videoHeight==`number`&&e.videoHeight>0?e.videoHeight:void 0,durationSec:typeof e.durationSec==`number`&&e.durationSec>0?e.durationSec:void 0,is4k:typeof e.is4k==`boolean`?e.is4k:void 0})).filter(e=>n||e.category!==`video`||!!e.filesManagerOnly).sort((e,t)=>{let n=N7(e.folderPath,t.folderPath);return n===0?M7(e.name,t.name):n}),folders:Array.from(new Set(e.folders||[])).sort(N7),rootName:e.rootName||`Internal Storage`,permissionGranted:e.permissionGranted!==!1,allFilesGranted:!!e.allFilesGranted}';
  if (!html.includes(a9ScanOrig)) throw new Error('Missing A9 scanInternalStorage hook');
  html = html.replace(a9ScanOrig, a9ScanPatch);

  const wnFilterOrig = 'Wn=(0,L.useMemo)(()=>m.filter(e=>e.category===`video`),[m])';
  const wnFilterPatch = 'Wn=(0,L.useMemo)(()=>m.filter(e=>e.category===`video`&&!e.filesManagerOnly),[m])';
  if (!html.includes(wnFilterOrig)) throw new Error('Missing Wn Saved Videos filter hook');
  html = html.replace(wnFilterOrig, wnFilterPatch);

  const l9WriteOrig =
    'async function L9(e,t,n){let r=b9();if(!(r!=null&&r.beginNativeFileWrite)||!(r!=null&&r.appendNativeFileChunk)||!(r!=null&&r.commitNativeFileWritePreservingDate)||!e||t.byteLength===0)return{written:!1};let i=``;try{let o=await r.beginNativeFileWrite();if(!(o!=null&&o.sessionId))return{written:!1};i=o.sessionId;let s=1572864;for(let e=0;e<t.byteLength;e+=s){let n=t.subarray(e,Math.min(e+s,t.byteLength)),o=await r.appendNativeFileChunk({sessionId:i,base64Chunk:I9(n)});if(!(o!=null&&o.ok)){var a;return await((a=r.cancelNativeFileWrite)==null?void 0:a.call(r,{sessionId:i}).catch(()=>{})),{written:!1}}}let c=await r.commitNativeFileWritePreservingDate({sessionId:i,absolutePath:e,preserveLastModifiedMs:n&&n>0?n:0});return i=``,{written:!!(c!=null&&c.written),size:typeof(c==null?void 0:c.size)==`number`?c.size:void 0,lastModified:typeof(c==null?void 0:c.lastModified)==`number`?c.lastModified:void 0}}catch{if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1}}}';
  const l9WritePatch =
    'async function L9(e,t,n,m){let r=b9();if(!(r!=null&&r.beginNativeFileWrite)||!(r!=null&&r.appendNativeFileChunk)||!(r!=null&&r.commitNativeFileWritePreservingDate)||!e||t.byteLength===0)return{written:!1};let i=``;try{let o=await r.beginNativeFileWrite();if(!(o!=null&&o.sessionId))return{written:!1};i=o.sessionId;let s=1572864;for(let e=0;e<t.byteLength;e+=s){let n=t.subarray(e,Math.min(e+s,t.byteLength)),o=await r.appendNativeFileChunk({sessionId:i,base64Chunk:I9(n)});if(!(o!=null&&o.ok)){var a;return await((a=r.cancelNativeFileWrite)==null?void 0:a.call(r,{sessionId:i}).catch(()=>{})),{written:!1}}}let __p={sessionId:i,absolutePath:e,preserveLastModifiedMs:n&&n>0?n:0};m&&m.title&&(__p.title=String(m.title)),m&&m.artist&&m.artist!==`<unknown>`&&(__p.artist=String(m.artist)),m&&m.album&&(__p.album=String(m.album));let c=await r.commitNativeFileWritePreservingDate(__p);return i=``,{written:!!(c!=null&&c.written),size:typeof(c==null?void 0:c.size)==`number`?c.size:void 0,lastModified:typeof(c==null?void 0:c.lastModified)==`number`?c.lastModified:void 0,needsAllFilesAccess:!!(c!=null&&c.needsAllFilesAccess),error:c==null?void 0:c.error,mediaStoreRescanned:!!(c==null?void 0:c.mediaStoreRescanned)}}catch{if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1}}}async function __nxUpdateFallbackRec(e,t){try{let r=await g5(),i=await new Promise((t,n)=>{let i=r.transaction(m5.FALLBACK_FILES,`readonly`).objectStore(m5.FALLBACK_FILES).get(e);i.onsuccess=()=>t(i.result),i.onerror=()=>n(i.error)});return i?(await b5(m5.FALLBACK_FILES,{...i,...t}),!0):!1}catch{return!1}}async function __nxWriteToFolderNative(e,t,n){let r=b9();if(!(r!=null&&r.beginNativeFileWrite)||!(r!=null&&r.appendNativeFileChunk)||!(r!=null&&r.commitNativeFileWriteToFolder))return{written:!1};let i=``;try{let o=await r.beginNativeFileWrite();if(!(o!=null&&o.sessionId))return{written:!1};i=o.sessionId;let s=new Uint8Array(await t.arrayBuffer()),c=1572864;for(let e=0;e<s.byteLength;e+=c){let n=s.subarray(e,Math.min(e+c,s.byteLength)),a=await r.appendNativeFileChunk({sessionId:i,base64Chunk:I9(n)});if(!(a!=null&&a.ok))return await r.cancelNativeFileWrite({sessionId:i}).catch(()=>{}),{written:!1}}let d=await r.commitNativeFileWriteToFolder({sessionId:i,folderRelativePath:e||``,fileName:t.name,preserveLastModifiedMs:n&&n>0?n:0});return i=``,{written:!!(d!=null&&d.written),needsAllFilesAccess:!!(d!=null&&d.needsAllFilesAccess)}}catch{if(i){var o;await((o=r.cancelNativeFileWrite)==null?void 0:o.call(r,{sessionId:i}).catch(()=>{}))}return{written:!1}}}async function __nxReqAllFiles(){let p=b9();if(p&&p.requestManageAllFilesAccess){try{await p.requestManageAllFilesAccess()}catch{}}else await C9(!0);return await S9()}';
  if (!html.includes(l9WriteOrig)) throw new Error('Missing L9 write hook');
  html = html.replace(l9WriteOrig, l9WritePatch);

  const fileOpsOrig =
    'async function j9(e){let t=b9();if(!t)return!1;try{let n=await t.deleteFileAtPath({absolutePath:e});return!!(n!=null&&n.deleted)}catch{return!1}}async function M9(e,t){let n=b9();if(!n)return!1;try{let r=await n.renameFileAtPath({absolutePath:e,newName:t});return!!(r!=null&&r.renamed)}catch{return!1}}async function N9(e,t){let n=b9();if(!n)return!1;try{let r=await n.createFolderAtPath({parentRelativePath:e,folderName:t});return!!(r!=null&&r.created)}catch{return!1}}';
  const fileOpsPatch =
    'async function j9(e){let t=b9();if(!t)return!1;try{let n=await t.deleteFileAtPath({absolutePath:e});return window.__NEXUS_LAST_FILE_ERR__=n&&n.needsAllFilesAccess?`needsAllFiles`:``,(!!(n!=null&&n.deleted))}catch{return!1}}async function M9(e,t,m){let n=b9();if(!n)return!1;try{let r=await n.renameFileAtPath({absolutePath:e,newName:t,...(typeof m==`number`&&m>0?{lastModifiedMs:Math.round(m)}:{})});return window.__NEXUS_LAST_FILE_ERR__=r&&r.needsAllFilesAccess?`needsAllFiles`:``,(!!(r!=null&&r.renamed))}catch{return!1}}async function N9(e,t){let n=b9();if(!n)return!1;try{let r=await n.createFolderAtPath({parentRelativePath:e,folderName:t});return window.__NEXUS_LAST_FILE_ERR__=r&&r.needsAllFilesAccess?`needsAllFiles`:``,(!!(r!=null&&r.created))}catch{return!1}}function __nxFmtDateLocal(e){if(!e||!Number.isFinite(e)||e<=0)return``;let t=new Date(e);if(Number.isNaN(t.getTime()))return``;let n=e=>String(e).padStart(2,`0`);return`${t.getFullYear()}-${n(t.getMonth()+1)}-${n(t.getDate())}T${n(t.getHours())}:${n(t.getMinutes())}:${n(t.getSeconds())}`}function __nxParseDateLocal(e){if(!e||typeof e!==`string`)return 0;let t=new Date(e).getTime();return Number.isFinite(t)&&t>0?Math.round(t):0}async function __nxSetMtimeNative(e,t){if(!e||!(t>0))return{updated:!1};let ms=Math.round(t);if(x9()){let n=b9();if(!(n!=null&&n.setFileLastModified))return{updated:!1};try{let r=await n.setFileLastModified({absolutePath:e,lastModifiedMs:ms});return window.__NEXUS_LAST_FILE_ERR__=r&&r.needsAllFilesAccess?`needsAllFiles`:``,{updated:!!(r!=null&&r.updated),lastModified:typeof(r==null?void 0:r.lastModified)==`number`?r.lastModified:ms,needsAllFilesAccess:!!(r&&r.needsAllFilesAccess)}}catch{return{updated:!1}}}if(window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.setNativeFileTime){try{let r=await window.__NEXUS_DESKTOP__.setNativeFileTime(e,ms);return{updated:!!(r&&r.updated),lastModified:typeof(r==null?void 0:r.lastModified)==`number`?r.lastModified:ms}}catch{return{updated:!1}}}return{updated:!1}}';
  if (!html.includes(fileOpsOrig)) throw new Error('Missing j9/M9/N9 file ops hook');
  html = html.replace(fileOpsOrig, fileOpsPatch);

  // 46. Truthful allFilesAccess syncing across er, Android focus listener, tr, sr, and import handlers
  const erPermsOrig =
    'D(t=>{let n={...t,musicAndAudio:!0,photosAndVideos:!0,allFilesAccess:!0,realTimeSyncEnabled:!0,displayOverOtherApps:!!(t.displayOverOtherApps&&e.overlayGranted)};return D5(n),n});';
  const erPermsPatch =
    'window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`)),D(t=>{let n={...t,musicAndAudio:!!e.granted,photosAndVideos:!!(e.granted||e.allFilesGranted),allFilesAccess:!!e.allFilesGranted,realTimeSyncEnabled:!0,displayOverOtherApps:!!(t.displayOverOtherApps&&e.overlayGranted)};return D5(n),n});';
  if (!html.includes(erPermsOrig)) throw new Error('Missing er perms sync hook');
  html = html.replace(erPermsOrig, erPermsPatch);

  const focusPermsOrig =
    'let e=await S9(),t=Qe.current&&e.overlayGranted;if(t&&(Qe.current=!1),D(n=>{let r=t?!0:!!(e.overlayGranted&&n.displayOverOtherApps),i=e.allFilesGranted||n.allFilesAccess,a=e.granted||n.musicAndAudio;if(n.allFilesAccess===i&&n.musicAndAudio===a&&n.displayOverOtherApps===r)return n;let o={...n,musicAndAudio:a,allFilesAccess:i,displayOverOtherApps:r};return D5(o),RT(o.displayOverOtherApps),o})';
  const focusPermsPatch =
    'let e=await S9(),t=Qe.current&&e.overlayGranted;if(t&&(Qe.current=!1),window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`)),D(n=>{let r=t?!0:!!(e.overlayGranted&&n.displayOverOtherApps),i=!!e.allFilesGranted,a=!!e.granted;if(n.allFilesAccess===i&&n.musicAndAudio===a&&n.displayOverOtherApps===r)return n;let o={...n,musicAndAudio:a,photosAndVideos:!!(a||i),allFilesAccess:i,displayOverOtherApps:r};return D5(o),RT(o.displayOverOtherApps),o})';
  if (!html.includes(focusPermsOrig)) throw new Error('Missing focus perms sync hook');
  html = html.replace(focusPermsOrig, focusPermsPatch);

  const trPermsOrig =
    'k5(t.entries,t.folders,`native`,t.rootName);let i={...E,musicAndAudio:!0,photosAndVideos:!0,allFilesAccess:!0,realTimeSyncEnabled:!0};';
  const trPermsPatch =
    'k5(t.entries,t.folders,`native`,t.rootName),window.__NEXUS_ALL_FILES_GRANTED__=!!e.allFilesGranted,window.dispatchEvent(new CustomEvent(`nexus:perms-updated`));let i={...E,musicAndAudio:!!e.granted,photosAndVideos:!!(e.granted||e.allFilesGranted),allFilesAccess:!!e.allFilesGranted,realTimeSyncEnabled:!0};';
  if (!html.includes(trPermsOrig)) throw new Error('Missing tr perms sync hook');
  html = html.replace(trPermsOrig, trPermsPatch);

  const srToggleOrig =
    'sr=e=>{let t=!E[e];e===`allFilesAccess`&&t&&x9()&&C9(!0);let n={...E,[e]:t};D(n),D5(n)}';
  const srTogglePatch =
    'sr=async e=>{if(x9()&&e===`allFilesAccess`){let p=await S9();await __nxReqAllFiles();U(p.allFilesGranted?`Opening Android "All files access" settings...`:`Turn ON "Allow access to manage all files", then return to auto-update.`);return}let t=!E[e];let n={...E,[e]:t};D(n),D5(n)}';
  if (!html.includes(srToggleOrig)) throw new Error('Missing sr toggle hook');
  html = html.replace(srToggleOrig, srTogglePatch);

  // 47. Upgrade Lr (tag/artwork writer) + oD (Modify Audio Artwork & Tags modal) to persist artwork across tag edits, write PC native disk files, report MediaStore status, and prompt 1-tap Manage All Files access
  const lrSaveOrig =
    'if(n){let r=await m9(n);if(r){let d,f;if(t.coverBlob instanceof Blob){let e=await Dw(t.coverBlob,2048);d=e.bytes,f=e.mime}let p=await Ew(r,n.extension,{title:a||void 0,artist:o&&o!==`<unknown>`?o:void 0,album:s||void 0,genre:c||void 0,year:l,lyrics:t.lyrics===void 0?u:t.lyrics.trim(),coverBytes:d,coverMime:f,removeCover:t.coverBlob===null});if(p){if(n.nativePath&&x9()){let t=await L9(n.nativePath,p.bytes,i);if(t.written){m=!0,y=n.relativePath||`Internal Storage`;let r=t.size??p.bytes.byteLength;h(t=>{let n=t.map(t=>t.id===e?{...t,size:r,lastModified:i}:t);return k5(n.filter(e=>e.id.startsWith(`native:`)),g,`native`,`Internal Storage`),n})}}else if(n.handle){if(await h9(n.handle,p.bytes)){m=!0,y=n.relativePath||n.name;let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new File([t.buffer],n.name,{type:p.mime||n.mimeType,lastModified:i});h(t=>{let n=t.map(t=>t.id===e?{...t,size:p.bytes.byteLength,lastModified:i,file:r}:t);return k5(n.filter(e=>e.id.startsWith(`fs:`)),g,`fs`,v==null?void 0:v.name),n})}}else if(n.id.startsWith(`local:`)){let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new Blob([t.buffer],{type:p.mime||n.mimeType||`audio/mpeg`});if(await p7(e,r,i)){m=!0,y=`Local App Storage`;let t=new File([r],n.name,{type:r.type,lastModified:i});h(n=>n.map(n=>n.id===e?{...n,size:r.size,lastModified:i,file:t}:n))}}if(t.exportCopy){let e=new Uint8Array(p.bytes.byteLength);e.set(p.bytes);let t=new Blob([e.buffer],{type:p.mime}),r=URL.createObjectURL(t),i=document.createElement(`a`);i.href=r,i.download=n.name,i.click(),setTimeout(()=>URL.revokeObjectURL(r),1500),_=!0}}}}return U(m?`Saved changes to internal storage (song date preserved)`:`Updated artwork, tags & lyrics (song date preserved)`),{wroteToStorage:m,exportedCopy:_,storageLocation:y}}';
  const lrSavePatch =
    'let __needPerm=!1,__errMsg=``,__hasCustomDt=typeof t.customLastModifiedMs==`number`&&Number.isFinite(t.customLastModifiedMs)&&t.customLastModifiedMs>0;if(n){let r=await m9(n);if(r){let __srcCover=t.coverBlob instanceof Blob?t.coverBlob:t.coverBlob===void 0&&f&&d instanceof Blob?d:null,_cbBytes,_cbMime;if(__srcCover){let e=await Dw(__srcCover,1080);_cbBytes=e.bytes,_cbMime=e.mime}let p=await Ew(r,n.extension,{title:a||void 0,artist:o&&o!==`<unknown>`?o:void 0,album:s||void 0,genre:c||void 0,year:l,lyrics:t.lyrics===void 0?u:t.lyrics.trim(),coverBytes:_cbBytes,coverMime:_cbMime,removeCover:t.coverBlob===null});if(p){if(n.nativePath&&x9()){let w=await L9(n.nativePath,p.bytes,i,{title:a,artist:o,album:s});if(w.written){m=!0,y=n.relativePath||`Internal Storage`;let r=w.size??p.bytes.byteLength;h(t=>{let n=t.map(t=>t.id===e?{...t,size:r,lastModified:i}:t);return k5(n.filter(e=>e.id.startsWith(`native:`)),g,`native`,`Internal Storage`),n})}else{__needPerm=!!w.needsAllFilesAccess,__errMsg=w.error||(w.needsAllFilesAccess?`Allow "Manage All Files" access so the app can overwrite song art & tags directly on your phone.`:`Could not write updated tags to phone storage.`)}}else if(n.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.writeNativeFile){let w=await window.__NEXUS_DESKTOP__.writeNativeFile(n.nativePath,p.bytes,i);if(w&&w.written){m=!0,y=n.nativePath;let nb=new Uint8Array(p.bytes.byteLength);nb.set(p.bytes);let nf=new File([nb.buffer],n.name,{type:p.mime||n.mimeType,lastModified:i});h(t=>t.map(t=>t.id===e?{...t,size:w.size??p.bytes.byteLength,lastModified:i,file:nf}:t))}else{__errMsg=(w&&w.error)||`Could not overwrite file on PC disk.`}}else if(n.handle){if(await h9(n.handle,p.bytes)){m=!0,y=n.relativePath||n.name;let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new File([t.buffer],n.name,{type:p.mime||n.mimeType,lastModified:i});h(t=>{let n=t.map(t=>t.id===e?{...t,size:p.bytes.byteLength,lastModified:i,file:r}:t);return k5(n.filter(e=>e.id.startsWith(`fs:`)),g,`fs`,v==null?void 0:v.name),n})}}else if(n.id.startsWith(`local:`)){let t=new Uint8Array(p.bytes.byteLength);t.set(p.bytes);let r=new Blob([t.buffer],{type:p.mime||n.mimeType||`audio/mpeg`});if(await p7(e,r,i)){m=!0,y=`Local App Storage`;let t=new File([r],n.name,{type:r.type,lastModified:i});h(n=>n.map(n=>n.id===e?{...n,size:r.size,lastModified:i,file:t}:n)),await __nxUpdateFallbackRec(e,{lastModified:i})}}if(t.exportCopy){let e=new Uint8Array(p.bytes.byteLength);e.set(p.bytes);let t=new Blob([e.buffer],{type:p.mime}),r=URL.createObjectURL(t),i=document.createElement(`a`);i.href=r,i.download=n.name,i.click(),setTimeout(()=>URL.revokeObjectURL(r),1500),_=!0}}else{__errMsg=`Audio format (.${n.extension}) tag writing was not completed.`}}else{__errMsg=`Could not read audio file bytes from storage.`}if(!m&&__hasCustomDt){if(n.nativePath){let tm=await __nxSetMtimeNative(n.nativePath,i);if(tm.updated){m=!0,y=n.relativePath||n.nativePath;h(t=>t.map(t=>t.id===e?{...t,lastModified:i}:t));x9()&&k5(Sn.current.filter(x=>x.id.startsWith(`native:`)).map(x=>x.id===e?{...x,lastModified:i}:x),g,`native`,`Internal Storage`)}else if(tm.needsAllFilesAccess){__needPerm=!0,__errMsg=`Allow "Manage All Files" access so the app can update song file date & time on your phone.`}}else{h(t=>t.map(t=>t.id===e?{...t,lastModified:i}:t));n.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(e,{lastModified:i});m=!0,y=n.relativePath||n.name}}let __nf=typeof t.newFileName==`string`?t.newFileName.replace(/[\\\\/:*?"<>|]/g,``).trim():``,__curEntry=Sn.current.find(x=>x.id===e)||n;if(__nf&&__curEntry&&__nf!==__curEntry.name){await ei(__curEntry,__nf,i);m||(y=__nf)}}return U(m?`Saved artwork, tags & file details to device storage`:__errMsg||`Updated artwork, tags & lyrics in player library`),{wroteToStorage:m,exportedCopy:_,storageLocation:y,needsAllFilesAccess:__needPerm,storageError:__errMsg}}';
  if (!html.includes(lrSaveOrig)) throw new Error('Missing Lr tag save hook');
  html = html.replace(lrSaveOrig, lrSavePatch);

  const odTopHooksOrig =
    '[O,k]=(0,L.useState)(!1);if((0,L.useEffect)(()=>{let r=!0;if(e&&t&&n){l(n.title||t.name.replace(/\\.[^.]+$/,``)),d(n.artist===`<unknown>`?``:n.artist||``),p(n.album||t.folderPath.split(`/`).pop()||``),h(n.genre||``),_(n.year?String(n.year):``);let e=n.lyrics||``;y(e),x(n.coverUrl),C(void 0),D(null),k(!1),e||m9(t).then(async e=>{if(!r||!e)return;let t=await pw(e).catch(()=>null);r&&t!=null&&t.lyrics&&y(e=>e||t.lyrics||``)})}return()=>{r=!1}},[e,t,n]),(0,L.useEffect)(()=>()=>{b&&b.startsWith(`blob:`)&&b!==(n==null?void 0:n.coverUrl)&&URL.revokeObjectURL(b)},[b,n==null?void 0:n.coverUrl]),!e||!t||!n)return null;';
  const odTopHooksPatch =
    '[O,k]=(0,L.useState)(!1),[nxNeedPerm,nxSetNeedPerm]=(0,L.useState)(!1),[nxFileName,nxSetFileName]=(0,L.useState)(``),[nxDateStr,nxSetDateStr]=(0,L.useState)(``),[nxOrigDateMs,nxSetOrigDateMs]=(0,L.useState)(0);if((0,L.useEffect)(()=>{let r=!0;if(e&&t&&n){l(n.title||t.name.replace(/\\.[^.]+$/,``)),d(n.artist===`<unknown>`?``:n.artist||``),p(n.album||t.folderPath.split(`/`).pop()||``),h(n.genre||``),_(n.year?String(n.year):``);let e=n.lyrics||``;y(e),x(n.coverUrl),C(void 0),D(null),k(!1),nxSetNeedPerm(!1);let __om=(n.originalFileDate&&n.originalFileDate>0&&(!(t.lastModified>0)||n.originalFileDate<=t.lastModified)?n.originalFileDate:0)||(t.lastModified>0?t.lastModified:0)||(n.addedAt>0?n.addedAt:0)||Date.now();nxSetFileName(t.name),nxSetOrigDateMs(__om),nxSetDateStr(__nxFmtDateLocal(__om)),e||m9(t).then(async e=>{if(!r||!e)return;let t=await pw(e).catch(()=>null);r&&t!=null&&t.lyrics&&y(e=>e||t.lyrics||``)})}return()=>{r=!1}},[e,t,n]),(0,L.useEffect)(()=>()=>{b&&b.startsWith(`blob:`)&&b!==(n==null?void 0:n.coverUrl)&&URL.revokeObjectURL(b)},[b,n==null?void 0:n.coverUrl]),(0,L.useEffect)(()=>{let up=()=>{window.__NEXUS_ALL_FILES_GRANTED__&&nxSetNeedPerm(!1)};return window.addEventListener(`nexus:perms-updated`,up),()=>{window.removeEventListener(`nexus:perms-updated`,up)}},[]),!e||!t||!n)return null;';
  if (!html.includes(odTopHooksOrig)) throw new Error('Missing oD top hooks');
  html = html.replace(odTopHooksOrig, odTopHooksPatch);

  const odStateOrig =
    'N=async(e=!1)=>{T(!0),D(null);try{let n=g.trim(),r=n?Number(n):NaN,o=Number.isInteger(r)&&r>=1900&&r<=2099?r:void 0,s=await a(t.id,{title:c.trim()||t.name.replace(/\\.[^.]+$/,``),artist:u.trim()||`<unknown>`,album:f.trim(),genre:m.trim(),year:o,lyrics:v.trim(),coverBlob:S,exportCopy:e});s!=null&&s.wroteToStorage?D(s.storageLocation?`Saved artwork, tags & lyrics to ${s.storageLocation} (song date preserved).`:`Saved artwork, tags & lyrics directly to internal storage (song date preserved).`):s!=null&&s.exportedCopy?D(`Saved in library and exported updated audio file (song date preserved).`):D(`Artwork, tags & lyrics updated in your library (song date preserved).`),setTimeout(()=>{i()},650)}finally{T(!1)}};';
  const odStatePatch =
    'N=async(e=!1)=>{T(!0),D(null),nxSetNeedPerm(!1);try{let n=g.trim(),r=n?Number(n):NaN,o=Number.isInteger(r)&&r>=1900&&r<=2099?r:void 0,__dtChanged=nxDateStr&&nxDateStr!==__nxFmtDateLocal(nxOrigDateMs),__dtMs=__dtChanged?__nxParseDateLocal(nxDateStr):0,__fn=nxFileName.trim(),s=await a(t.id,{title:c.trim()||t.name.replace(/\\.[^.]+$/,``),artist:u.trim()||`<unknown>`,album:f.trim(),genre:m.trim(),year:o,lyrics:v.trim(),coverBlob:S,exportCopy:e,newFileName:__fn&&__fn!==t.name?__fn:void 0,customLastModifiedMs:__dtMs>0?__dtMs:void 0});if(s!=null&&s.wroteToStorage){D(s.storageLocation?`Saved artwork, tags & file details directly to device (${s.storageLocation}).`:`Saved artwork, tags & file details directly to device storage.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.exportedCopy){D(`Saved in library and exported updated audio file.`),setTimeout(()=>{i()},700)}else if(s!=null&&s.needsAllFilesAccess){nxSetNeedPerm(!0),D(`Updated inside player only — Android blocked modifying "${t.name}" until "Allow access to manage all files" is turned ON.`)}else if(s!=null&&s.storageError){D(`Updated inside player only (${s.storageError}). You can also Export the updated file below.`)}else{D(`Artwork, tags & details updated in your library.`),setTimeout(()=>{i()},700)}}finally{T(!1)}};';
  if (!html.includes(odStateOrig)) throw new Error('Missing oD save state hook');
  html = html.replace(odStateOrig, odStatePatch);

  const odStatusBannerOrig =
    'E&&(0,$.jsx)(`p`,{className:`rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300`,children:E}),';
  const odStatusBannerPatch =
    'E&&(0,$.jsxs)(`div`,{className:`rounded-xl border px-3 py-2.5 text-xs ${nxNeedPerm?`border-amber-500/40 bg-amber-500/10 text-amber-200`:`border-emerald-500/30 bg-emerald-500/10 text-emerald-300`}`,children:[(0,$.jsx)(`p`,{children:E}),nxNeedPerm&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>{void __nxReqAllFiles()},className:`mt-2 flex min-h-[38px] w-full items-center justify-center rounded-lg bg-amber-400 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-300`,children:`Enable "Allow Manage All Files" on Phone`})]}),';
  if (!html.includes(odStatusBannerOrig)) throw new Error('Missing oD banner hook');
  html = html.replace(odStatusBannerOrig, odStatusBannerPatch);

  // 48. Upgrade File Manager ops (App + eD) for PC native disk, Android Manage All Files, Move to Folder, Upload to Phone Folder, and Reveal in Explorer
  const krMkdirOrig =
    'Kr=async(e,t)=>{let n=t.replace(/[\\\\/]/g,``).trim();if(!n)return;let r=e?`${e}/${n}`:n;if(v&&!b){if(await v9(v,e,n)){await $n(),U(`Created folder "${n}"`);return}}else if($e&&x9()&&await N9(e,n)){await $n(),U(`Created folder "${n}"`);return}_(e=>Array.from(new Set([...e,r])).sort()),U(`Created folder "${n}"`)},';
  const krMkdirPatch =
    'Kr=async(e,t)=>{let n=t.replace(/[\\\\/:*?"<>|]/g,``).trim();if(!n)return;let r=e?`${e}/${n}`:n;if(v&&!b){if(await v9(v,e,n)){await $n(),U(`Created folder "${n}"`);return}}else if(x9()){let ok=await N9(e,n);if(ok){await $n(),U(`Created folder "${n}"`);return}if(window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Allow "Manage All Files" in Permissions to create folders on phone storage`);return}}else if(window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.createNativeFolder){let sample=Sn.current.find(f=>f.nativePath&&(e?f.folderPath===e:f.folderPath===``))||Sn.current.find(f=>f.nativePath);if(sample&&sample.nativePath){let sep=sample.nativePath.includes(`\\\\`)?`\\\\`:`/`,parts=sample.nativePath.split(/[\\\\/]/);parts.pop();if(!(e&&sample.folderPath===e)&&sample.folderPath){let sp=sample.folderPath.split(`/`).filter(Boolean);for(let k=0;k<sp.length&&parts.length>1;k++)parts.pop();if(e)parts.push(...e.split(`/`).filter(Boolean))}parts.push(n);await window.__NEXUS_DESKTOP__.createNativeFolder(parts.join(sep))}}_(e=>Array.from(new Set([...e,r])).sort(N7)),U(`Created folder "${n}"`)},';
  if (!html.includes(krMkdirOrig)) throw new Error('Missing Kr mkdir hook');
  html = html.replace(krMkdirOrig, krMkdirPatch);

  const qrUploadOrig =
    'let r=(n==null?void 0:n.allowVideos)!==!1,i=e&&e!==`Internal Storage`?e:``,a=r?Array.from(t):Array.from(t).filter(e=>e9(e.name,e.type)!==`video`);if(a.length===0){U(`Videos are skipped in folder uploads — add videos manually in the Videos tab`);return}let o=a.some(e=>e9(e.name,e.type)===`video`);for(let e of a)e.lastModified>0&&(Ye.current[e.name]=e.lastModified);if(v&&!b&&!o){let e=await y9(v,i,a);if(e>0){await $n(),U(`Saved ${e} file(s) inside "${i||v.name}"`);return}}';
  const qrUploadPatch =
    'let r=(n==null?void 0:n.allowVideos)!==!1,i=e&&e!==`Internal Storage`?e:``,a=r?Array.from(t):Array.from(t).filter(e=>e9(e.name,e.type)!==`video`);if(a.length===0){U(`Videos are skipped in folder uploads — add videos manually in the Videos tab`);return}let o=a.some(e=>e9(e.name,e.type)===`video`);for(let e of a)e.lastModified>0&&(Ye.current[e.name]=e.lastModified);if(v&&!b&&!o){let e=await y9(v,i,a);if(e>0){await $n(),U(`Saved ${e} file(s) inside "${i||v.name}"`);return}}if(x9()&&$e&&a.length<=25){let savedN=0,needAF=!1;for(let f of a){let wr=await __nxWriteToFolderNative(i,f,f.lastModified||0);if(wr.written)savedN++;else if(wr.needsAllFilesAccess)needAF=!0}if(savedN>0){await $n(),U(`Saved ${savedN} file(s) directly to phone folder "${i||`Internal Storage`}"`);return}if(needAF)U(`Grant "Manage All Files" to save files directly to phone storage — saving in app library`)}';
  if (!html.includes(qrUploadOrig)) throw new Error('Missing qr upload hook');
  html = html.replace(qrUploadOrig, qrUploadPatch);

  const eiTiNiOrig =
    'ei=async(e,t)=>{let n=t.replace(/[\\\\/]/g,``).trim();if(n&&n!==e.name){if(e.handle&&e.parentHandle){if(await _9(e,n)){await $n(),U(`Renamed to "${n}"`);return}}else if(e.nativePath&&x9()&&await M9(e.nativePath,n)){await $n(),U(`Renamed to "${n}"`);return}h(t=>t.map(t=>t.id===e.id?{...t,name:n,relativePath:t.folderPath?`${t.folderPath}/${n}`:n}:t)),U(`Renamed to "${n}"`)}},ti=async e=>{let t=!1;e.handle&&e.parentHandle?t=await g9(e):e.nativePath&&x9()&&(t=await j9(e.nativePath)),h(t=>t.filter(t=>t.id!==e.id)),Qn([e.id]),yn(e=>e+1),t?(await $n(),U(`THE RECONING OF ALL THINGS: deleted "${e.name}" from phone & player`)):U(`Deleted "${e.name}" from player`)},ni=async e=>{if(e.length===0)return;if(e.length===1){await ti(e[0]);return}let t=!1,n=[];for(let r of e){let e=!1;r.handle&&r.parentHandle?e=await g9(r):r.nativePath&&x9()&&(e=await j9(r.nativePath)),e&&(t=!0),n.push(r.id)}let r=new Set(n);h(e=>e.filter(e=>!r.has(e.id))),Qn(n),yn(e=>e+n.length),t&&await $n(),U(`Deleted ${n.length} items`)},';
  const eiTiNiPatch =
    'ei=async(e,t,ms)=>{let n=(t||e.name||``).replace(/[\\\\/:*?"<>|]/g,``).trim()||e.name,__ms=typeof ms==`number`&&Number.isFinite(ms)&&ms>0?Math.round(ms):0,__rn=n!==e.name;if(!__rn&&!(__ms>0))return;let __syncMeta=async(nameNow,msNow,extra={})=>{let nrp=e.folderPath?`${e.folderPath}/${nameNow}`:nameNow,fm=msNow>0?msNow:e.lastModified;msNow>0&&(Ye.current[nameNow]=msNow);h(t=>t.map(t=>t.id===e.id?{...t,name:nameNow,relativePath:nrp,lastModified:fm,...extra}:t));e.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(e.id,{name:nameNow,relativePath:nrp,lastModified:fm,...extra});if(We.current[e.id]){let curM=We.current[e.id],pm={...curM,...(msNow>0?{addedAt:msNow,originalFileDate:msNow}:{})};We.current={...We.current,[e.id]:pm};await N5(pm);j(t=>({...t,[e.id]:pm}));if(e.id.startsWith(`native:`)&&nameNow!==e.name){let nid=`native:${nrp}`,nm={...pm,id:nid};We.current={...We.current,[nid]:nm};await N5(nm);j(t=>({...t,[nid]:nm}))}}};if(e.handle&&e.parentHandle){if(__rn){if(await _9(e,n)){await __syncMeta(n,__ms),await $n(),U(__ms>0?`Renamed to "${n}" & updated date`:`Renamed to "${n}"`);return}}else if(__ms>0){await __syncMeta(e.name,__ms),U(`Updated file date & time`);return}}else if(e.nativePath&&x9()){if(__rn){if(await M9(e.nativePath,n,__ms)){await __syncMeta(n,__ms),await $n(),U(__ms>0?`Renamed "${n}" & updated date on phone`:`Renamed to "${n}" on phone`);return}if(window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Enable "Manage All Files" to rename this file on phone storage`);return}}else if(__ms>0){let wr=await __nxSetMtimeNative(e.nativePath,__ms);if(wr.updated){await __syncMeta(e.name,__ms),await $n(),U(`Updated date & time on phone`);return}if(wr.needsAllFilesAccess||window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Enable "Manage All Files" to change file date & time on phone storage`);return}}}else if(e.nativePath&&!x9()&&window.__NEXUS_DESKTOP__){if(__rn&&window.__NEXUS_DESKTOP__.renameNativeFile){let r=await window.__NEXUS_DESKTOP__.renameNativeFile(e.nativePath,n,__ms);if(r&&r.renamed){let np=r.newAbsolutePath,nu=window.__NEXUS_DESKTOP__.resolveNativeUrl(np)||e.nativeUrl,lm=__ms>0?__ms:(r.lastModified>0?r.lastModified:e.lastModified);await __syncMeta(n,lm,{nativePath:np,nativeUrl:nu}),U(__ms>0?`Renamed "${n}" & updated date on PC disk`:`Renamed "${n}" on PC disk`);return}}else if(__ms>0&&window.__NEXUS_DESKTOP__.setNativeFileTime){let r=await window.__NEXUS_DESKTOP__.setNativeFileTime(e.nativePath,__ms);if(r&&r.updated){await __syncMeta(e.name,__ms),U(`Updated date & time on PC disk`);return}}}await __syncMeta(n,__ms),U(__rn&&__ms>0?`Renamed to "${n}" & updated date`:__rn?`Renamed to "${n}"`:`Updated file date & time`)},ti=async e=>{let t=!1;if(e.handle&&e.parentHandle)t=await g9(e);else if(e.nativePath&&x9()){t=await j9(e.nativePath);if(!t&&window.__NEXUS_LAST_FILE_ERR__===`needsAllFiles`){U(`Enable "Manage All Files" to delete "${e.name}" from phone storage`);return}}else if(e.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.deleteNativeFile){let r=await window.__NEXUS_DESKTOP__.deleteNativeFile(e.nativePath);t=!!(r&&r.deleted)}h(t=>t.filter(t=>t.id!==e.id)),Qn([e.id]),yn(e=>e+1),t?(x9()&&await $n(),U(`Deleted "${e.name}" from device storage & player`)):U(`Deleted "${e.name}" from player`)},ni=async e=>{if(e.length===0)return;if(e.length===1){await ti(e[0]);return}let t=!1,n=[];for(let r of e){let ok=!1;if(r.handle&&r.parentHandle)ok=await g9(r);else if(r.nativePath&&x9())ok=await j9(r.nativePath);else if(r.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.deleteNativeFile){let d=await window.__NEXUS_DESKTOP__.deleteNativeFile(r.nativePath);ok=!!(d&&d.deleted)}ok&&(t=!0),n.push(r.id)}let r=new Set(n);h(e=>e.filter(e=>!r.has(e.id))),Qn(n),yn(e=>e+n.length),t&&x9()&&await $n(),U(`Deleted ${n.length} items${t?` from storage`:``}`)},__nxMoveFiles=async(entries,targetRel)=>{let cleanRel=String(targetRel||``).replace(/^[\\\\/]+|[\\\\/]+$/g,``).trim(),moved=0,needAF=!1;for(let f of entries){let ok=!1;if(f.nativePath&&x9()){let plug=b9();if(plug&&plug.moveFileAtPath){let res=await plug.moveFileAtPath({absolutePath:f.nativePath,targetFolderRelativePath:cleanRel});if(res&&res.moved)ok=!0;else if(res&&res.needsAllFilesAccess)needAF=!0}}else if(f.handle&&f.parentHandle&&v){try{let dir=v;if(cleanRel)for(let p of cleanRel.split(`/`).filter(Boolean))dir=await dir.getDirectoryHandle(p,{create:!0});let file=await f.handle.getFile(),nh=await dir.getFileHandle(f.name,{create:!0}),wr=await nh.createWritable();await wr.write(await file.arrayBuffer()),await wr.close(),await f.parentHandle.removeEntry(f.name),ok=!0}catch{}}else if(f.nativePath&&!x9()&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.moveNativeFile&&window.__NEXUS_DESKTOP__.resolveNativeUrl){let sample=Sn.current.find(x=>x.nativePath&&(cleanRel?x.folderPath===cleanRel:x.folderPath===``)),dstDir=``;if(sample&&sample.nativePath){dstDir=sample.nativePath.replace(/[\\\\/][^\\\\/]+$/,``)}else{let sep=f.nativePath.includes(`\\\\`)?`\\\\`:`/`,parts=f.nativePath.split(/[\\\\/]/);parts.pop();if(f.folderPath){let sp=f.folderPath.split(`/`).filter(Boolean);for(let k=0;k<sp.length&&parts.length>1;k++)parts.pop()}if(cleanRel)parts.push(...cleanRel.split(`/`).filter(Boolean));dstDir=parts.join(sep)}if(dstDir){let res=await window.__NEXUS_DESKTOP__.moveNativeFile(f.nativePath,dstDir);if(res&&res.moved){let np=res.newAbsolutePath,nu=window.__NEXUS_DESKTOP__.resolveNativeUrl(np)||f.nativeUrl,nrp=cleanRel?`${cleanRel}/${f.name}`:f.name;ok=!0;h(t=>t.map(x=>x.id===f.id?{...x,folderPath:cleanRel,relativePath:nrp,nativePath:np,nativeUrl:nu}:x)),f.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(f.id,{folderPath:cleanRel,relativePath:nrp,nativePath:np,nativeUrl:nu})}}}else{let nrp=cleanRel?`${cleanRel}/${f.name}`:f.name;h(t=>t.map(x=>x.id===f.id?{...x,folderPath:cleanRel,relativePath:nrp}:x)),f.id.startsWith(`local:`)&&await __nxUpdateFallbackRec(f.id,{folderPath:cleanRel,relativePath:nrp}),ok=!0}if(ok)moved++}cleanRel&&_(e=>Array.from(new Set([...e,cleanRel])).sort(N7));if(moved>0&&(x9()||v))await $n();if(needAF&&moved===0)U(`Enable "Manage All Files" in Permissions to move phone files`);else U(moved>0?`Moved ${moved} file(s) to "${cleanRel||`Internal Storage`}"`:`Could not move selected file(s)`)},';
  if (!html.includes(eiTiNiOrig)) throw new Error('Missing ei/ti/ni hook');
  html = html.replace(eiTiNiOrig, eiTiNiPatch);

  // Pass onMoveFiles prop to eD
  const edCallOrig =
    'onRenameFile:ei,onDeleteFile:ti,onDeleteFiles:ni,onOpenAudio:';
  const edCallPatch =
    'onRenameFile:ei,onDeleteFile:ti,onDeleteFiles:ni,onMoveFiles:__nxMoveFiles,onOpenAudio:';
  if (!html.includes(edCallOrig)) throw new Error('Missing eD onMoveFiles call prop');
  html = html.replace(edCallOrig, edCallPatch);

  // Wire onMoveFiles, move-modal state, and Manage All Files status banner inside eD
  const edSigOrig =
    'onRenameFile:m,onDeleteFile:h,onDeleteFiles:g,onOpenAudio:_,';
  const edSigPatch =
    'onRenameFile:m,onDeleteFile:h,onDeleteFiles:g,onMoveFiles:nxMove,onOpenAudio:_,';
  if (!html.includes(edSigOrig)) throw new Error('Missing eD signature hook');
  html = html.replace(edSigOrig, edSigPatch);

  const edStateOrig =
    '[me,he]=(0,L.useState)(null),[ge,_e]=(0,L.useState)(``),[ve,ye]=(0,L.useState)(!1),[be,xe]=(0,L.useState)(``),';
  const edStatePatch =
    '[me,he]=(0,L.useState)(null),[ge,_e]=(0,L.useState)(``),[nxRenDt,nxSetRenDt]=(0,L.useState)(``),[nxRenOrigMs,nxSetRenOrigMs]=(0,L.useState)(0),[ve,ye]=(0,L.useState)(!1),[be,xe]=(0,L.useState)(``),[nxMvList,nxSetMvList]=(0,L.useState)(null),[nxMvDest,nxSetMvDest]=(0,L.useState)(``),[nxAFOk,nxSetAFOk]=(0,L.useState)(()=>typeof window<`u`&&!!window.__NEXUS_ALL_FILES_GRANTED__);(0,L.useEffect)(()=>{let fn=()=>nxSetAFOk(!!window.__NEXUS_ALL_FILES_GRANTED__);return window.addEventListener(`nexus:perms-updated`,fn),()=>window.removeEventListener(`nexus:perms-updated`,fn)},[]);let ';
  if (!html.includes(edStateOrig)) throw new Error('Missing eD state hook');
  html = html.replace(edStateOrig, edStatePatch);

  const edHeaderBannerOrig =
    '(0,$.jsx)(`input`,{ref:Ce,type:`file`,multiple:!0,webkitdirectory:``,directory:``,className:`hidden`,onChange:e=>{e.target.files&&e.target.files.length>0&&p(M,e.target.files,{allowVideos:!1}),e.target.value=``}})]}),';
  const edHeaderBannerPatch =
    '(0,$.jsx)(`input`,{ref:Ce,type:`file`,multiple:!0,webkitdirectory:``,directory:``,className:`hidden`,onChange:e=>{e.target.files&&e.target.files.length>0&&p(M,e.target.files,{allowVideos:!1}),e.target.value=``}})]}),(typeof window<`u`&&window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform()&&!nxAFOk)&&(0,$.jsxs)(`div`,{className:`mt-2 flex items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs text-amber-100`,children:[(0,$.jsx)(`span`,{className:`min-w-0 flex-1 leading-snug`,children:`Enable "Manage All Files" to edit song art, rename, move, or delete all phone files.`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{void __nxReqAllFiles()},className:`shrink-0 rounded-lg bg-amber-300 px-3 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-amber-200`,children:`Allow All Files`})]}),';
  if (!html.includes(edHeaderBannerOrig)) throw new Error('Missing eD All Files banner hook');
  html = html.replace(edHeaderBannerOrig, edHeaderBannerPatch);

  const edPickMoveOrig =
    ',(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>void ht(),className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-red-400 hover:bg-red-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Xt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Delete`})]})';
  const edPickMovePatch =
    ',(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>{nxSetMvDest(M||``),nxSetMvList(ft)},className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-sky-300 hover:bg-sky-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Ke,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Move`})]}),(0,$.jsxs)(`button`,{type:`button`,disabled:ft.length===0,onClick:()=>void ht(),className:`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-red-400 hover:bg-red-950/50 disabled:opacity-35 whitespace-nowrap`,children:[(0,$.jsx)(Xt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Delete`})]})';
  if (!html.includes(edPickMoveOrig)) throw new Error('Missing eD pick bar Move hook');
  html = html.replace(edPickMoveOrig, edPickMovePatch);

  const edMenuMoveOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{he(V),_e(V.name),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ct,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Rename`})]}),';
  const edMenuMovePatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let __om=V.lastModified>0?V.lastModified:Date.now();he(V),_e(V.name),nxSetRenOrigMs(__om),nxSetRenDt(__nxFmtDateLocal(__om)),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ct,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Rename / Date & Time`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSetMvDest(V.folderPath||``),nxSetMvList([V]),ue(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ke,{className:`h-4 w-4 text-sky-400`}),(0,$.jsx)(`span`,{children:`Move to Folder`})]}),(V.nativePath&&typeof window<`u`&&window.__NEXUS_DESKTOP__&&window.__NEXUS_DESKTOP__.revealInFolder)&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{let p=V.nativePath;ue(null),window.__NEXUS_DESKTOP__.revealInFolder(p)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Ze,{className:`h-4 w-4 text-amber-300`}),(0,$.jsx)(`span`,{children:`Reveal in Explorer`})]}),';
  if (!html.includes(edMenuMoveOrig)) throw new Error('Missing eD 3-dot Move/Reveal hook');
  html = html.replace(edMenuMoveOrig, edMenuMovePatch);

  const edCreateFolderEndOrig =
    'className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Create`})]})]})}),';
  const edCreateFolderEndPatch =
    edCreateFolderEndOrig +
    'nxMvList&&nxMvList.length>0&&(0,$.jsx)(`div`,{className:`fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4`,onClick:()=>nxSetMvList(null),children:(0,$.jsxs)(`form`,{onClick:e=>e.stopPropagation(),onSubmit:async e=>{e.preventDefault(),nxMove&&await nxMove(nxMvList,nxMvDest),nxSetMvList(null),ct.exitPickMode()},className:`w-full max-w-md space-y-4 rounded-2xl border border-zinc-800 bg-[#141418] p-5`,children:[(0,$.jsx)(`h3`,{className:`font-display text-base font-semibold text-white`,children:`Move ${nxMvList.length} File${nxMvList.length===1?``:`s`} to Folder`}),(0,$.jsx)(`input`,{type:`text`,value:nxMvDest,onChange:e=>nxSetMvDest(e.target.value),placeholder:`Destination folder (leave blank for Internal Storage root)`,className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-white focus:border-amber-300 focus:outline-none`}),(0,$.jsxs)(`div`,{className:`steady-scroll max-h-44 space-y-1 overflow-y-auto rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetMvDest(``),className:`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs ${nxMvDest===``?`bg-amber-300/20 font-semibold text-amber-200`:`text-zinc-300 hover:bg-zinc-900`}`,children:`Internal Storage (Root)`}),n.slice(0,80).map(fn=>(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetMvDest(fn),className:`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs ${nxMvDest===fn?`bg-amber-300/20 font-semibold text-amber-200`:`text-zinc-300 hover:bg-zinc-900`}`,children:fn},fn))]}),(0,$.jsxs)(`div`,{className:`flex justify-end gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetMvList(null),className:`min-h-[44px] rounded-xl px-4 text-sm text-zinc-400 hover:text-white`,children:`Cancel`}),(0,$.jsx)(`button`,{type:`submit`,className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Move Here`})]})]})}),';
  if (!html.includes(edCreateFolderEndOrig)) throw new Error('Missing eD Move modal hook');
  html = html.replace(edCreateFolderEndOrig, edCreateFolderEndPatch);

  // 49. Add complete Video View Forms (List, List Form, Compact, Grid, Theater Grid, Folders, Quality, Format) + 9 Sort/Ordering options + Search in Saved Videos
  const deVidStateOrig =
    '[Fn,K]=(0,L.useState)(()=>W7(`symphony_audio_sort_v2`,{field:`folder`,direction:`asc`})),In=e=>{K(e),G7(`symphony_audio_sort_v2`,e)},';
  const deVidStatePatch =
    deVidStateOrig +
    '[nxVidView,nxSetVidView]=(0,L.useState)(()=>{try{return localStorage.getItem(`symphony_video_view_v1`)||`list`}catch{return`list`}}),nxSaveVidView=m=>{nxSetVidView(m);try{localStorage.setItem(`symphony_video_view_v1`,m)}catch{}},[nxVidSort,nxSetVidSort]=(0,L.useState)(()=>W7(`symphony_video_sort_v1`,{field:`dateAdded`,direction:`desc`})),nxSaveVidSort=s=>{nxSetVidSort(s),G7(`symphony_video_sort_v1`,s)},[nxVidSearch,nxSetVidSearch]=(0,L.useState)(``),[nxVidMenu,nxSetVidMenu]=(0,L.useState)(null),nxVidCtrlRef=(0,L.useRef)(null),[nxFavTick,nxSetFavTick]=(0,L.useState)(0);(0,L.useEffect)(()=>{let fn=()=>nxSetFavTick(x=>x+1);return window.addEventListener(`nexus:video-favs-updated`,fn),()=>window.removeEventListener(`nexus:video-favs-updated`,fn)},[]),(0,L.useEffect)(()=>{if(!nxVidMenu)return;let onDown=e=>{nxVidCtrlRef.current&&!nxVidCtrlRef.current.contains(e.target)&&nxSetVidMenu(null)},onKey=e=>{e.key===`Escape`&&nxSetVidMenu(null)};return document.addEventListener(`pointerdown`,onDown),document.addEventListener(`keydown`,onKey),()=>{document.removeEventListener(`pointerdown`,onDown),document.removeEventListener(`keydown`,onKey)}},[nxVidMenu]);let ';
  if (!html.includes(deVidStateOrig)) throw new Error('Missing DE video organizer state hook');
  html = html.replace(deVidStateOrig, deVidStatePatch);
  // Remove stray `;let ` boundary before next comma by closing statement cleanly with `let ` already replaced: wait, in `let a=1, nxVidView..., [Ln,Rn]=...` we must keep comma chaining! Let's inspect and make sure we didn't introduce `;let ` before `[Ln,Rn]`!

  const deNaSortOrig =
    'na=(0,L.useMemo)(()=>V7(t,Fn.field===`plays`?{field:`folder`,direction:`asc`}:Fn,{getLabel:e=>e.name.replace(/\\.[^.]+$/,``),getDateAdded:e=>e.lastModified,getYear:e=>L7(e).year,getSize:e=>e.size,getFolderPath:e=>e.folderPath,getFileName:e=>e.name}),[t,Fn]),';
  const deNaSortPatch =
    'na=(0,L.useMemo)(()=>{let q=nxVidSearch.trim().toLowerCase(),list=q?t.filter(e=>e.name.toLowerCase().includes(q)||(e.folderPath||``).toLowerCase().includes(q)||(e.extension||``).toLowerCase().includes(q)):[...t],dir=nxVidSort.direction===`asc`?1:-1,hub=typeof window<`u`?window.__NEXUS_HUB__:null,getQ=e=>{let r=n[e.id];return r&&r.videoWidth&&r.videoHeight?Math.min(r.videoWidth,r.videoHeight):(r&&r.videoHeight)||(r&&r.videoWidth)||0},getDur=e=>{let r=n[e.id];return(r&&r.duration>0?r.duration:0)||e.durationSec||0},getRes=e=>{let d=getDur(e);return(hub&&hub.getSavedResumeSec&&hub.getSavedResumeSec(e.id,d,`video:`+e.name+`:`+e.size))||0},getFav=e=>hub&&hub.isVideoFavorite&&hub.isVideoFavorite(e.id)?1:0;return list.sort((a,b)=>{let f=nxVidSort.field;if(f===`alpha`)return M7(a.name.replace(/\\.[^.]+$/,``),b.name.replace(/\\.[^.]+$/,``))*dir;if(f===`dateAdded`){let d=(a.lastModified||0)-(b.lastModified||0);return d===0?M7(a.name,b.name):d*dir}if(f===`duration`){let d=getDur(a)-getDur(b);return d===0?M7(a.name,b.name):d*dir}if(f===`resolution`){let d=getQ(a)-getQ(b);return d===0?M7(a.name,b.name):d*dir}if(f===`size`){let d=(a.size||0)-(b.size||0);return d===0?M7(a.name,b.name):d*dir}if(f===`folder`){let d=N7(a.folderPath||``,b.folderPath||``);return d===0?M7(a.name,b.name)*dir:d*dir}if(f===`format`){let d=M7((a.extension||``).toUpperCase(),(b.extension||``).toUpperCase());return d===0?M7(a.name,b.name):d*dir}if(f===`recent`){let ra=getRes(a),rb=getRes(b),pa=ra>=2?1:0,pb=rb>=2?1:0;if(pa!==pb)return(pb-pa)*(dir===-1?1:-1);let d=ra-rb;return d===0?((a.lastModified||0)-(b.lastModified||0))*dir:d*dir}if(f===`favorites`){let d=getFav(a)-getFav(b);return d===0?M7(a.name,b.name):d*dir}return M7(a.name,b.name)*dir})},[t,n,nxVidSearch,nxVidSort,nxFavTick]),';
  if (!html.includes(deNaSortOrig)) throw new Error('Missing DE na sort hook');
  html = html.replace(deNaSortOrig, deNaSortPatch);

  const deVideosStart =
    'Math.abs(+qi)<=1&&(0,$.jsxs)(`div`,{className:rn?`mx-auto max-w-6xl xl:max-w-7xl px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsx)(`div`,{className:`px-3 pt-3 pb-2`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}})';
  const deVideosTailMarker =
    'mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)})})]})';
  const dvsIdx = html.indexOf(deVideosStart);
  const dvtIdx = html.indexOf(deVideosTailMarker, dvsIdx);
  if (dvsIdx === -1 || dvtIdx === -1) throw new Error('Missing DE Saved Videos render block');
  const deVideosEnd = dvtIdx + deVideosTailMarker.length;

  const deVideosReplacement =
    'Math.abs(+qi)<=1&&(()=>{let __vForms=[{id:`list`,label:`List`,desc:`Standard video rows`},{id:`detailed`,label:`List Form`,desc:`Full metadata rows`},{id:`compact`,label:`Compact`,desc:`Dense compact rows`},{id:`grid`,label:`Grid View`,desc:`Thumbnail card grid`},{id:`large-grid`,label:`Theater Grid`,desc:`Large widescreen cards`},{id:`folders`,label:`Folders`,desc:`Grouped by folder`},{id:`resolution`,label:`Quality`,desc:`Grouped by 4K / HD / SD`},{id:`format`,label:`Format`,desc:`Grouped by file type`}],__vSorts=[{id:`dateAdded`,label:`Date Added`,asc:`Oldest`,desc:`Newest`},{id:`alpha`,label:`Name`,asc:`A → Z`,desc:`Z → A`},{id:`duration`,label:`Duration`,asc:`Shortest`,desc:`Longest`},{id:`resolution`,label:`Quality`,asc:`Lowest`,desc:`4K First`},{id:`size`,label:`File Size`,asc:`Smallest`,desc:`Largest`},{id:`folder`,label:`Folder`,asc:`Tree A → Z`,desc:`Tree Z → A`},{id:`format`,label:`Format`,asc:`A → Z`,desc:`Z → A`},{id:`recent`,label:`Resume / Progress`,asc:`Unwatched`,desc:`In Progress`},{id:`favorites`,label:`Favorites`,asc:`Others First`,desc:`Favorites First`}],__curForm=__vForms.find(x=>x.id===nxVidView)||__vForms[0],__curSort=__vSorts.find(x=>x.id===nxVidSort.field)||__vSorts[0],__wide=(rn||nxVidView===`grid`||nxVidView===`large-grid`||nxVidView===`detailed`||nxVidView===`folders`||nxVidView===`resolution`||nxVidView===`format`),__iconFor=(id)=>{let c=`h-3.5 w-3.5 shrink-0`;return id===`grid`||id===`large-grid`?(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`rect`,{x:`3`,y:`3`,width:`7`,height:`7`,rx:`1.5`}),(0,$.jsx)(`rect`,{x:`14`,y:`3`,width:`7`,height:`7`,rx:`1.5`}),(0,$.jsx)(`rect`,{x:`3`,y:`14`,width:`7`,height:`7`,rx:`1.5`}),(0,$.jsx)(`rect`,{x:`14`,y:`14`,width:`7`,height:`7`,rx:`1.5`})]}):id===`compact`?(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`path`,{d:`M4 6h16M4 10h16M4 14h16M4 18h16`})]}):id===`detailed`?(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`rect`,{x:`3`,y:`4`,width:`18`,height:`16`,rx:`2`}),(0,$.jsx)(`path`,{d:`M3 10h18M9 10v10`})]}):id===`folders`?(0,$.jsx)(Ke,{className:c}):(0,$.jsxs)(`svg`,{viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,className:c,children:[(0,$.jsx)(`path`,{d:`M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01`})]})},__getInfo=e=>{let r=n[e.id],i=e.name.replace(/\\.[^.]+$/,``),a=r!=null&&r.videoWidth&&r!=null&&r.videoHeight?Math.min(r.videoWidth,r.videoHeight):(r==null?void 0:r.videoHeight)||(r==null?void 0:r.videoWidth)||0,o=a>=2160||(r&&r.is4k)||e.is4k?`4K`:a>0?`${a}P`:``,dur=(r&&r.duration>0?r.duration:0)||e.durationSec||0,s=dur>0?n9(dur):``,vr=(window.__NEXUS_HUB__&&window.__NEXUS_HUB__.getSavedResumeSec&&window.__NEXUS_HUB__.getSavedResumeSec(e.id,dur,`video:`+e.name+`:`+e.size))||0,pct=dur>1&&vr>=2?Math.min(99,Math.round(vr/dur*100)):0,ext=(e.extension||`MP4`).toUpperCase(),sz=t9(e.size),fld=e.folderPath||`Internal Storage`;return{r,i,a,o,dur,s,vr,pct,ext,sz,fld}},__pickBox=(e,sel,sm)=>(0,$.jsx)(`div`,{"data-pick-rail":`true`,role:`checkbox`,"aria-checked":sel,"aria-label":`Select ${e.name}`,onTouchStart:t=>Ca.handleRailTouchStart(e.id,t),onMouseDown:t=>Ca.handleRailMouseDown(e.id,t),onClick:t=>{t.stopPropagation(),Ca.togglePicked(e.id)},style:{touchAction:`none`},className:`flex ${sm?`h-9 w-9`:`h-11 w-11`} shrink-0 cursor-pointer items-center justify-center rounded-xl`,children:(0,$.jsx)(`span`,{className:`flex h-6 w-6 items-center justify-center rounded-lg border transition-colors`,style:sel?{backgroundColor:X.accentLight,borderColor:X.accentLight,color:X.accentContrastText}:{borderColor:`rgba(255,255,255,0.28)`,backgroundColor:`rgba(0,0,0,0.45)`},children:sel&&(0,$.jsx)(Te,{className:`h-4 w-4 stroke-[3]`})})}),__renderItem=(e,mode)=>{let sel=Ca.pickedSet.has(e.id),{r,i,o,s,vr,pct,ext,sz,fld}=__getInfo(e),sub=[o,s,vr>=2?`Left ${n9(vr)}`:``].filter(Boolean).join(` | `)||`${ext} · ${sz}`,onTap=()=>{Ca.suppressNextClickRef.current||(Ca.pickMode?Ca.togglePicked(e.id):(k(),ri(e)))};if(mode===`grid`||mode===`large-grid`){let lg=mode===`large-grid`;return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`group flex flex-col overflow-hidden rounded-2xl border transition-colors ${Ca.pickMode?`select-none`:``} ${sel?`border-white/40`:`border-white/10 bg-zinc-950/65 hover:border-white/25 hover:bg-white/5`}`,style:sel?{backgroundColor:X.accentSoftBg,borderColor:X.accentLight}:void 0,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`relative aspect-video w-full overflow-hidden bg-zinc-900/90 text-left focus:outline-none`,children:[r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]`}):(0,$.jsx)(`div`,{className:`flex h-full w-full items-center justify-center`,style:{color:X.accentLight},children:(0,$.jsx)(Ve,{className:lg?`h-9 w-9`:`h-7 w-7`})}),o&&(0,$.jsx)(`span`,{className:`absolute top-2 left-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white backdrop-blur-sm`,children:o}),s&&(0,$.jsx)(`span`,{className:`absolute right-2 bottom-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-white backdrop-blur-sm`,children:s}),Ca.pickMode&&(0,$.jsx)(`div`,{className:`absolute top-1.5 right-1.5`,children:__pickBox(e,sel,!0)}),pct>0&&(0,$.jsx)(`div`,{className:`absolute inset-x-0 bottom-0 h-1 bg-black/60`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${pct}%`,backgroundColor:X.accentLight}})})]}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5 px-2.5 py-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`min-w-0 flex-1 text-left focus:outline-none`,children:[(0,$.jsx)(`p`,{className:`truncate ${lg?`text-sm`:`text-xs`} font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-0.5 truncate font-mono text-[10px] text-zinc-400 tabular-nums`,children:vr>=2?`Left ${n9(vr)} · ${sz}`:`${ext} · ${sz}${lg&&fld!==`Internal Storage`?` · ${fld}`:``}`})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-8 shrink-0 items-center justify-center rounded-lg px-1 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`})]})]},e.id)}if(mode===`compact`){return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[50px] w-full items-center gap-2 rounded-xl px-2.5 py-1 transition-colors ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!0),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-2.5 text-left focus:outline-none`,children:[(0,$.jsx)(`div`,{className:`flex h-9 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-zinc-900`,style:{color:X.accentLight},children:r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-4 w-4`})}),(0,$.jsx)(`p`,{className:`min-w-0 flex-1 truncate text-xs sm:text-sm font-medium ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`span`,{className:`hidden sm:inline shrink-0 font-mono text-[11px] text-zinc-400 tabular-nums`,children:sub})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-8 shrink-0 items-center justify-center rounded-lg px-1 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10`})]},e.id)}if(mode===`detailed`){return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[84px] w-full items-center gap-3 rounded-2xl border border-white/10 bg-zinc-950/60 px-3 py-2.5 transition-colors ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg,borderColor:X.accentLight}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!1),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-3.5 text-left focus:outline-none`,children:[(0,$.jsxs)(`div`,{className:`relative flex h-[64px] w-[114px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/90`,style:{color:X.accentLight},children:[r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-5 w-5`}),pct>0&&(0,$.jsx)(`div`,{className:`absolute inset-x-0 bottom-0 h-1 bg-black/60`,children:(0,$.jsx)(`div`,{className:`h-full`,style:{width:`${pct}%`,backgroundColor:X.accentLight}})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm sm:text-[15px] font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsxs)(`div`,{className:`mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-300`,children:[o&&(0,$.jsx)(`span`,{className:`rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 font-semibold`,children:o}),s&&(0,$.jsx)(`span`,{className:`rounded-md border border-white/15 bg-white/5 px-1.5 py-0.5 tabular-nums`,children:s}),(0,$.jsx)(`span`,{className:`rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5`,children:ext}),(0,$.jsx)(`span`,{className:`rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 tabular-nums`,children:sz}),vr>=2&&(0,$.jsx)(`span`,{className:`rounded-md px-1.5 py-0.5 font-semibold`,style:{backgroundColor:X.accentSoftBg,color:X.accentLight},children:`Left ${n9(vr)}`}),fld!==`Internal Storage`&&(0,$.jsx)(`span`,{className:`truncate max-w-[160px] text-zinc-400`,children:fld})]})]})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-11 shrink-0 items-center justify-center rounded-xl px-1.5 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)}return(0,$.jsxs)(`div`,{"data-pick-id":e.id,onTouchStart:t=>Ca.handleRowTouchStart(e.id,t),onTouchEnd:Ca.handleRowTouchEnd,onTouchCancel:Ca.handleRowTouchEnd,className:`lightweight-row flex min-h-[76px] w-full items-center gap-2.5 rounded-2xl px-3 py-2 transition-colors ${rn?`border border-white/10 bg-zinc-950/50`:``} ${Ca.pickMode?`select-none`:``} ${sel?``:`hover:bg-white/10`}`,style:sel?{backgroundColor:X.accentSoftBg}:void 0,children:[Ca.pickMode&&__pickBox(e,sel,!1),(0,$.jsxs)(`button`,{type:`button`,onClick:onTap,className:`flex min-w-0 flex-1 items-center gap-4 text-left focus:outline-none`,children:[(0,$.jsx)(`div`,{className:`flex h-[64px] w-[114px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/90`,style:{color:X.accentLight},children:r!=null&&r.coverUrl?(0,$.jsx)(`img`,{src:r.coverUrl,alt:i,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(Ve,{className:`h-5 w-5`})}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-[15px] font-semibold leading-snug ${sel?``:`text-white`}`,style:sel?{color:X.accentLight}:void 0,children:i}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-xs font-medium tabular-nums text-zinc-300/80`,children:sub})]})]}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoMp3Button&&window.__NEXUS_HUB__.mountVideoMp3Button(el,e)},className:`flex h-11 shrink-0 items-center justify-center rounded-xl px-1.5 transition-colors hover:bg-white/10`}),(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountVideoFavButton&&window.__NEXUS_HUB__.mountVideoFavButton(el,e)},className:`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/10`})]},e.id)},__renderBody=()=>{if(na.length===0)return(0,$.jsx)(`p`,{className:`px-6 py-12 text-center text-sm text-zinc-400`,children:`No matching videos found.`});if(nxVidView===`folders`||nxVidView===`resolution`||nxVidView===`format`){let gm=new Map;for(let e of na){let{a,ext,fld}=__getInfo(e),k=nxVidView===`folders`?fld:nxVidView===`format`?`.${ext} Videos`:a>=2160?`4K UHD (2160p+)`:a>=1080?`Full HD (1080p)`:a>=720?`HD (720p)`:a>0?`SD (${a}p)`:`Standard / Other`,arr=gm.get(k)||[];arr.push(e),gm.set(k,arr)}let groups=Array.from(gm.entries());return(0,$.jsx)(`div`,{className:`space-y-4 p-3 sm:p-4`,children:groups.map(([gName,items])=>(0,$.jsxs)(`section`,{className:`rounded-2xl border border-white/10 bg-zinc-950/50 p-3`,children:[(0,$.jsxs)(`div`,{className:`mb-2.5 flex items-center justify-between gap-2 border-b border-white/10 pb-2`,children:[(0,$.jsx)(`h3`,{className:`truncate font-display text-xs font-semibold uppercase tracking-wider text-zinc-200`,children:gName}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] text-zinc-400 tabular-nums`,children:`${items.length} video${items.length===1?``:`s`}`})]}),(0,$.jsx)(`div`,{className:`grid grid-cols-1 gap-2 md:grid-cols-2`,children:items.map(e=>__renderItem(e,`list`))})]},gName))})}let cls=nxVidView===`grid`?`grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 lg:grid-cols-4`:nxVidView===`large-grid`?`grid grid-cols-1 gap-3.5 p-3 sm:grid-cols-2 lg:grid-cols-3`:nxVidView===`detailed`?`grid grid-cols-1 gap-2.5 p-3 lg:grid-cols-2`:nxVidView===`compact`?`space-y-1 px-2 py-2`:rn?`grid grid-cols-1 gap-3 p-4 xl:grid-cols-2`:`space-y-0.5 px-1 py-1.5`;return(0,$.jsx)(`div`,{className:cls,children:na.map(e=>__renderItem(e,nxVidView))})};return(0,$.jsxs)(`div`,{className:__wide?`mx-auto max-w-6xl xl:max-w-7xl px-2 sm:px-4`:`mx-auto max-w-3xl`,children:[(0,$.jsx)(`div`,{className:`px-3 pt-3 pb-2`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountTileGrid(el)}}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`h2`,{className:`font-display text-base font-semibold text-white`,children:`Saved Videos`}),(0,$.jsxs)(`p`,{className:`font-mono text-xs text-zinc-400`,children:[nxVidSearch.trim()?`${na.length} of ${t.length}`:t.length,` `,t.length===1?`video`:`videos`,` added by you`]})]}),(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openVideoToMp3&&window.__NEXUS_HUB__.openVideoToMp3()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:13,height:13,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0`,children:[(0,$.jsx)(`path`,{d:`M9 18V5l12-2v13`}),(0,$.jsx)(`circle`,{cx:`6`,cy:`18`,r:`3`}),(0,$.jsx)(`circle`,{cx:`18`,cy:`16`,r:`3`})]}),(0,$.jsx)(`span`,{children:`Video to MP3`})]}),(0,$.jsx)(`input`,{ref:oi,type:`file`,accept:`${Z7},.srt,.vtt,.ass,.ssa`,multiple:!0,onChange:e=>{e.target.files&&e.target.files.length>0&&(ne(e.target.files,void 0,{allowVideos:!0}),e.target.value=``)},className:`hidden`}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:[(0,$.jsx)(Zt,{className:`h-3.5 w-3.5`}),(0,$.jsx)(`span`,{children:`Upload Video / Subtitles`})]})]})]}),t.length>0&&(0,$.jsxs)(`div`,{ref:nxVidCtrlRef,className:`relative z-20 space-y-2 border-b border-white/10 px-4 py-2.5`,children:[(0,$.jsxs)(`div`,{className:`flex flex-wrap items-center gap-2`,children:[(0,$.jsxs)(`div`,{className:`flex min-w-[160px] flex-1 items-center gap-2 rounded-xl border border-white/15 bg-zinc-950/90 px-3`,children:[(0,$.jsx)(Ft,{className:`h-3.5 w-3.5 shrink-0 text-zinc-400`}),(0,$.jsx)(`input`,{type:`text`,value:nxVidSearch,onChange:e=>nxSetVidSearch(e.target.value),placeholder:`Search videos...`,className:`min-h-[36px] w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none`}),nxVidSearch&&(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetVidSearch(``),"aria-label":`Clear video search`,className:`text-zinc-400 hover:text-white`,children:(0,$.jsx)(nn,{className:`h-3.5 w-3.5`})})]}),(0,$.jsxs)(`div`,{className:`relative flex items-center gap-1.5`,children:[(0,$.jsxs)(`div`,{className:`inline-flex h-9 items-center overflow-hidden rounded-xl border border-white/15 bg-zinc-950/90`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetVidMenu(m=>m===`sort`?null:`sort`),className:`flex h-full items-center gap-1.5 px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10`,children:[(0,$.jsx)(`span`,{className:`text-zinc-400`,children:`Order:`}),(0,$.jsx)(`span`,{style:{color:X.accentLight},children:__curSort.label}),(0,$.jsx)(`span`,{className:`text-[10px] text-zinc-400`,children:`▾`})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSaveVidSort({field:nxVidSort.field,direction:nxVidSort.direction===`asc`?`desc`:`asc`}),title:nxVidSort.direction===`asc`?__curSort.asc:__curSort.desc,"aria-label":`Toggle sort direction`,className:`flex h-full items-center border-l border-white/10 px-2.5 font-mono text-xs font-bold text-zinc-200 hover:bg-white/10`,children:nxVidSort.direction===`asc`?`↑`:`↓`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSetVidMenu(m=>m===`form`?null:`form`),className:`flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-zinc-950/90 px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10`,children:[__iconFor(nxVidView),(0,$.jsx)(`span`,{children:__curForm.label}),(0,$.jsx)(`span`,{className:`text-[10px] text-zinc-400`,children:`▾`})]}),nxVidMenu===`sort`&&(0,$.jsxs)(`div`,{className:`steady-scroll absolute top-11 right-0 z-40 max-h-80 w-60 overflow-y-auto rounded-2xl border border-white/15 bg-[#121216]/95 p-1.5 shadow-2xl backdrop-blur-xl`,children:[(0,$.jsx)(`p`,{className:`px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400`,children:`Order Videos By`}),__vSorts.map(o=>{let act=nxVidSort.field===o.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{act?nxSaveVidSort({field:o.id,direction:nxVidSort.direction===`asc`?`desc`:`asc`}):nxSaveVidSort({field:o.id,direction:o.id===`alpha`||o.id===`folder`||o.id===`format`?`asc`:`desc`}),nxSetVidMenu(null)},className:`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${act?`font-semibold`:`text-zinc-200 hover:bg-white/10`}`,style:act?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:[(0,$.jsx)(`span`,{children:o.label}),(0,$.jsx)(`span`,{className:`font-mono text-[10px] opacity-80`,children:act?(nxVidSort.direction===`asc`?o.asc:o.desc):o.desc})]},o.id)})]}),nxVidMenu===`form`&&(0,$.jsxs)(`div`,{className:`steady-scroll absolute top-11 right-0 z-40 max-h-80 w-64 overflow-y-auto rounded-2xl border border-white/15 bg-[#121216]/95 p-1.5 shadow-2xl backdrop-blur-xl`,children:[(0,$.jsx)(`p`,{className:`px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400`,children:`All Display Forms`}),__vForms.map(f=>{let act=nxVidView===f.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{nxSaveVidView(f.id),nxSetVidMenu(null)},className:`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${act?`font-semibold`:`text-zinc-200 hover:bg-white/10`}`,style:act?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:[__iconFor(f.id),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate`,children:f.label}),(0,$.jsx)(`p`,{className:`truncate text-[10px] opacity-70`,children:f.desc})]})]},f.id)})]})]})]}),(0,$.jsx)(`div`,{className:`no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5`,children:__vForms.map(f=>{let act=nxVidView===f.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>nxSaveVidView(f.id),className:`flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${act?``:`border-white/10 bg-zinc-950/80 text-zinc-300 hover:bg-white/10 hover:text-white`}`,style:act?{backgroundColor:X.accentLight,borderColor:X.accentLight,color:X.accentContrastText}:void 0,children:[__iconFor(f.id),(0,$.jsx)(`span`,{children:f.label})]},f.id)})})]}),t.length===0?(0,$.jsxs)(`div`,{className:`px-6 py-16 text-center`,children:[(0,$.jsx)(Ve,{className:`mx-auto h-10 w-10 text-zinc-600`}),(0,$.jsx)(`p`,{className:`mt-3 text-sm text-zinc-300`,children:`No uploaded videos yet.`}),(0,$.jsx)(`p`,{className:`mt-1 text-xs text-zinc-500`,children:`Only songs auto-scan from your folders — upload the videos you want saved here.`}),(0,$.jsx)(`div`,{className:`mt-4 flex flex-wrap items-center justify-center gap-2`,children:(0,$.jsx)(`button`,{type:`button`,onClick:()=>{var e;return(e=oi.current)==null?void 0:e.click()},className:`rounded-xl px-4 py-2 text-xs font-semibold`,style:{backgroundImage:Fa,color:X.accentContrastText},children:`Upload Video & Subtitles`})})]}):__renderBody()]})})()';

  html = html.slice(0, dvsIdx) + deVideosReplacement + html.slice(deVideosEnd);

  // 50. Eliminate the "Delete All Uploaded Media & Reset Library" button & wipe handler
  const deleteAllBlockOrig =
    'a>0&&(0,$.jsxs)($.Fragment,{children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{m(),t()},className:`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-sm font-medium text-amber-200 hover:bg-amber-500/20 transition-colors sm:col-span-2`,children:[(0,$.jsx)(nt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Rescan All Songs, Tags, Folders & Names`})]}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{S(),t()},className:`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-rose-200 hover:bg-rose-500/20 transition-colors sm:col-span-2`,children:[(0,$.jsx)(Xt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Delete All Uploaded Media & Reset Library`})]})]})';
  const deleteAllBlockPatch =
    'a>0&&(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{m(),t()},className:`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-sm font-medium text-amber-200 hover:bg-amber-500/20 transition-colors sm:col-span-2`,children:[(0,$.jsx)(nt,{className:`h-4 w-4 shrink-0`}),(0,$.jsx)(`span`,{children:`Rescan All Songs, Tags, Folders & Names`})]})';
  if (!html.includes(deleteAllBlockOrig)) throw new Error('Missing Delete All Uploaded Media button hook');
  html = html.replace(deleteAllBlockOrig, deleteAllBlockPatch);
  html = html.replace('onClearAllUploadedData:lr', 'onClearAllUploadedData:()=>{}');

  // 51. Prefer customLastModifiedMs if supplied, otherwise true originalFileDate / disk file lastModified over import addedAt in Lr
  const lrOrigDateOrig =
    'i=n&&Ye.current[n.name]||(r!=null&&r.originalFileDate&&r.originalFileDate>0?r.originalFileDate:0)||(r!=null&&r.addedAt&&r.addedAt>0?r.addedAt:0)||(n!=null&&n.lastModified&&n.lastModified>0?n.lastModified:0)||Date.now();';
  const lrOrigDatePatch =
    'i=(typeof t.customLastModifiedMs==`number`&&Number.isFinite(t.customLastModifiedMs)&&t.customLastModifiedMs>0?Math.round(t.customLastModifiedMs):0)||(r!=null&&r.originalFileDate&&r.originalFileDate>0&&(!(n!=null&&n.lastModified>0)||r.originalFileDate<=n.lastModified)?r.originalFileDate:0)||(n!=null&&n.lastModified&&n.lastModified>0?n.lastModified:0)||(n&&Ye.current[n.name])||(r!=null&&r.addedAt&&r.addedAt>0?r.addedAt:0)||Date.now();';
  if (!html.includes(lrOrigDateOrig)) throw new Error('Missing Lr original date hook');
  html = html.replace(lrOrigDateOrig, lrOrigDatePatch);

  // 52. Add File Name & Date/Time modifier inside oD (Modify Audio Artwork & Tags) and Date/Time modifier inside eD Rename modal
  const odTitleFieldOrig =
    '(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`label`,{className:`mb-1 block text-xs font-medium text-zinc-400`,children:`Title`}),(0,$.jsx)(`input`,{type:`text`,value:c,onChange:e=>l(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none`,placeholder:`Track title`})]}),';
  const odTitleFieldPatch =
    '(0,$.jsxs)(`div`,{className:`grid grid-cols-1 gap-3 sm:grid-cols-2`,children:[(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`label`,{className:`mb-1 block text-xs font-medium text-zinc-400`,children:`File Name`}),(0,$.jsx)(`input`,{type:`text`,value:nxFileName,onChange:e=>nxSetFileName(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none`,placeholder:`song.mp3`})]}),(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex items-center justify-between gap-2`,children:[(0,$.jsx)(`label`,{className:`block text-xs font-medium text-zinc-400`,children:`File Date & Time`}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetDateStr(__nxFmtDateLocal(nxOrigDateMs)),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Original`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetDateStr(__nxFmtDateLocal(Date.now())),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Now`})]})]}),(0,$.jsx)(`input`,{type:`datetime-local`,step:1,value:nxDateStr,onChange:e=>nxSetDateStr(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 font-mono text-xs text-zinc-100 [color-scheme:dark] focus:border-violet-500 focus:outline-none`})]})]}),' + odTitleFieldOrig;
  if (!html.includes(odTitleFieldOrig)) throw new Error('Missing oD Title field hook');
  html = html.replace(odTitleFieldOrig, odTitleFieldPatch);

  const edRenameModalOrig =
    'onSubmit:async e=>{e.preventDefault(),ge.trim()&&(await m(me,ge.trim()),he(null))},className:`w-full max-w-sm space-y-4 rounded-2xl border border-zinc-800 bg-[#141418] p-5`,children:[(0,$.jsx)(`h3`,{className:`font-display text-base font-semibold text-white`,children:`Rename File`}),(0,$.jsx)(`input`,{type:`text`,value:ge,onChange:e=>_e(e.target.value),autoFocus:!0,className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-white focus:border-amber-300 focus:outline-none`}),(0,$.jsxs)(`div`,{className:`flex justify-end gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>he(null),className:`min-h-[44px] rounded-xl px-4 text-sm text-zinc-400 hover:text-white`,children:`Cancel`}),(0,$.jsx)(`button`,{type:`submit`,className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Rename`})]})';
  const edRenameModalPatch =
    'onSubmit:async e=>{e.preventDefault();let __nm=ge.trim()||me.name,__dtChg=nxRenDt&&nxRenDt!==__nxFmtDateLocal(nxRenOrigMs),__dtMs=__dtChg?__nxParseDateLocal(nxRenDt):nxRenOrigMs;await m(me,__nm,__dtMs>0?__dtMs:void 0),he(null)},className:`w-full max-w-sm space-y-4 rounded-2xl border border-zinc-800 bg-[#141418] p-5`,children:[(0,$.jsx)(`h3`,{className:`font-display text-base font-semibold text-white`,children:`Rename & Date / Time`}),(0,$.jsxs)(`div`,{children:[(0,$.jsx)(`label`,{className:`mb-1 block text-xs font-medium text-zinc-400`,children:`File Name`}),(0,$.jsx)(`input`,{type:`text`,value:ge,onChange:e=>_e(e.target.value),autoFocus:!0,className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 text-sm text-white focus:border-amber-300 focus:outline-none`})]}),(0,$.jsxs)(`div`,{children:[(0,$.jsxs)(`div`,{className:`mb-1 flex items-center justify-between gap-2`,children:[(0,$.jsx)(`label`,{className:`block text-xs font-medium text-zinc-400`,children:`File Date & Time`}),(0,$.jsxs)(`div`,{className:`flex items-center gap-1.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetRenDt(__nxFmtDateLocal(nxRenOrigMs||me.lastModified||Date.now())),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Original`}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>nxSetRenDt(__nxFmtDateLocal(Date.now())),className:`rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-800 hover:text-white`,children:`Now`})]})]}),(0,$.jsx)(`input`,{type:`datetime-local`,step:1,value:nxRenDt,onChange:e=>nxSetRenDt(e.target.value),className:`min-h-[44px] w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 font-mono text-xs text-white [color-scheme:dark] focus:border-amber-300 focus:outline-none`})]}),(0,$.jsxs)(`div`,{className:`flex justify-end gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>he(null),className:`min-h-[44px] rounded-xl px-4 text-sm text-zinc-400 hover:text-white`,children:`Cancel`}),(0,$.jsx)(`button`,{type:`submit`,className:`min-h-[44px] rounded-xl bg-amber-300 px-5 text-sm font-semibold text-zinc-950`,children:`Save`})]})';
  if (!html.includes(edRenameModalOrig)) throw new Error('Missing eD Rename modal hook');
  html = html.replace(edRenameModalOrig, edRenameModalPatch);

  // 53. Add "Add to Clock" menu items in Song 3-dot menu (DE) and NowPlaying 3-dot menu
  const songAddClockOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Un([Ln.id]),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Et,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Add to playlist`})]}),';
  const songAddClockPatch =
    songAddClockOrig +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.addSongsToClock&&window.__NEXUS_HUB__.addSongsToClock([Ln.id]),Rn(null)},className:`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 text-sm text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(ke,{className:`h-4 w-4 text-amber-300`}),(0,$.jsx)(`span`,{children:`Add to Clock`})]}),';
  if (!html.includes(songAddClockOrig)) throw new Error('Missing song Add to Clock menu hook');
  html = html.replace(songAddClockOrig, songAddClockPatch);

  const npAddClockOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),yr(!0)},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(Yt,{className:`h-4 w-4 text-zinc-400`}),(0,$.jsx)(`span`,{children:`Sleep Timer`})]}),';
  const npAddClockPatch =
    npAddClockOrig +
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),aa&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.addSongsToClock&&window.__NEXUS_HUB__.addSongsToClock([aa.id]),window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},className:`flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-zinc-100 hover:bg-zinc-800`,children:[(0,$.jsx)(ke,{className:`h-4 w-4 text-amber-300`}),(0,$.jsx)(`span`,{children:`Clock & Alarms`})]}),';
  if (!html.includes(npAddClockOrig)) throw new Error('Missing NowPlaying Add to Clock menu hook');
  html = html.replace(npAddClockOrig, npAddClockPatch);

  // 54. Apply NEXUS #1 Cyber-HUD Aesthetic (Orbitron branding, PCB header traces, dual-ring SVG reticles, multi-color layered SVG tabs, armored octagonal neon art frames, golden active scanner row, multi-color SVG mini dock, and sculpted V-bevel bottom console)
  html = html.split('<meta name="theme-color" content="#09090b" />').join('<meta name="theme-color" content="#050a0f" />');
  html = html
    .split('https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..700&family=JetBrains+Mono:wght@400;500;600&family=Outfit:wght@500;600;700&display=swap')
    .join('https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..700&family=JetBrains+Mono:wght@400;500;600&family=Orbitron:wght@700;800;900&family=Outfit:wght@500;600;700&display=swap');

  const cyberOwOrig =
    'Ow={bg:`#16161b`,bgSecondary:`#0d0d11`,miniBg:`#23232b`,isLight:!1,text:`#ffffff`,mutedText:`rgba(255, 255, 255, 0.72)`,subtleBorder:`rgba(255, 255, 255, 0.14)`,trackBg:`rgba(255, 255, 255, 0.2)`,trackFill:`#ffffff`,pillBg:`rgba(255, 255, 255, 0.12)`},kw={...Ow,headerBg:`#121216`,navBg:`rgba(9, 9, 11, 0.95)`,accent:`#f97316`,accentLight:`#fb923c`,accentGradientFrom:`#f97316`,accentGradientTo:`#f59e0b`,accentContrastText:`#09090b`,accentSoftBg:`rgba(245, 158, 11, 0.15)`,accentRowBg:`rgba(245, 158, 11, 0.16)`,accentBorder:`rgba(245, 158, 11, 0.42)`}';
  const cyberOwPatch =
    'Ow={bg:`#060f17`,bgSecondary:`#04090f`,miniBg:`rgba(6, 17, 27, 0.96)`,isLight:!1,text:`#f8fafc`,mutedText:`rgba(148, 163, 184, 0.92)`,subtleBorder:`rgba(34, 211, 238, 0.36)`,trackBg:`rgba(34, 211, 238, 0.22)`,trackFill:`#ffe600`,pillBg:`rgba(34, 211, 238, 0.12)`},kw={...Ow,headerBg:`rgba(6, 16, 26, 0.96)`,navBg:`rgba(4, 11, 18, 0.98)`,accent:`#ffe600`,accentLight:`#fde047`,accentGradientFrom:`#fff59d`,accentGradientTo:`#eab308`,accentContrastText:`#09090b`,accentSoftBg:`rgba(250, 204, 21, 0.16)`,accentRowBg:`rgba(250, 204, 21, 0.16)`,accentBorder:`rgba(250, 204, 21, 0.72)`}';
  if (!html.includes(cyberOwOrig)) throw new Error('Missing Cyber HUD Ow/kw palette hook');
  html = html.replace(cyberOwOrig, cyberOwPatch);

  // App outer shell + Sidebar branding
  const hudShellOrig = 'className:`relative flex h-dvh w-full overflow-hidden bg-[#09090b] text-zinc-100`';
  if (!html.includes(hudShellOrig)) throw new Error('Missing HUD outer shell hook');
  html = html.replace(hudShellOrig, 'className:`nexus-hud-shell relative flex h-dvh w-full overflow-hidden bg-[#050a0f] text-zinc-100`');

  const hudSidebarOrig = 'className:`relative z-20 flex w-60 shrink-0 flex-col justify-between border-r border-zinc-800/70 p-4 transition-colors duration-300 ${ci?``:si?`bg-black/65`:`bg-[#09090b]`}`';
  if (!html.includes(hudSidebarOrig)) throw new Error('Missing HUD sidebar hook');
  html = html.replace(hudSidebarOrig, 'className:`nexus-hud-sidebar relative z-20 flex w-60 shrink-0 flex-col justify-between border-r border-cyan-400/25 p-4 transition-colors duration-300 ${ci?``:si?`bg-black/65`:`bg-[#060d15]`}`');

  // Custom Cyberpunk NEXUS #1 Vector Wordmark (transparent, multi-layer cyan/magenta/yellow neon bevel + glitch slices + splatters)
  const hudWordmarkSvg = (uid, cls) => {
    const gPaths = [
      'M 28 21 L 41 21 L 51 54 L 60 25 L 79 14 L 58 75 L 47 75 L 36 42 L 26 73 L 11 85 Z',
      'M 76 26 H 117 L 114 35 H 85 L 82 44 H 107 L 104 53 H 79 L 76 62 H 106 L 102 71 H 63 Z',
      'M 122 26 H 137 L 145 40 L 187 12 L 166 32 L 152 48 L 165 71 H 150 L 142 57 L 107 85 L 124 62 L 134 47 Z',
      'M 183 26 H 196 L 187 59 H 204 L 213 26 H 225 L 213 66 L 205 71 H 175 L 171 65 Z',
      'M 231 26 H 267 L 263 35 H 238 L 236 43 H 258 L 262 48 L 256 66 L 248 71 H 214 L 218 62 H 245 L 247 53 H 224 L 220 48 L 225 30 Z',
      'M 282 26 H 289 L 279 71 H 272 Z',
      'M 295 26 H 302 L 292 71 H 285 Z',
      'M 269 39 H 304 L 302 46 H 267 Z',
      'M 266 52 H 301 L 299 59 H 264 Z',
      'M 322 15 H 336 L 320 74 L 303 81 L 316 30 L 304 38 L 306 27 Z',
    ];
    const renderGlyphGroup = (attrs) =>
      `(0,$.jsxs)(\`g\`,{${attrs},children:[${gPaths.map((d) => `(0,$.jsx)(\`path\`,{d:\`${d}\`})`).join(',')}]})`;
    return (
      `(0,$.jsxs)(\`svg\`,{role:\`img\`,"aria-label":\`NEXUS #1\`,viewBox:\`0 0 348 100\`,className:\`${cls}\`,fill:\`none\`,children:[` +
        `(0,$.jsxs)(\`defs\`,{children:[` +
          `(0,$.jsxs)(\`linearGradient\`,{id:\`nxLgFill-${uid}\`,x1:\`0%\`,y1:\`0%\`,x2:\`0%\`,y2:\`100%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,stopColor:\`#fff9a6\`}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`34%\`,stopColor:\`#ffe600\`}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`74%\`,stopColor:\`#ffd000\`}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,stopColor:\`#f59e0b\`})` +
          `]}),` +
          `(0,$.jsxs)(\`radialGradient\`,{id:\`nxLgYellowMist-${uid}\`,cx:\`50%\`,cy:\`50%\`,r:\`50%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,stopColor:\`#ffe600\`,stopOpacity:0.65}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,stopColor:\`#ffe600\`,stopOpacity:0})` +
          `]}),` +
          `(0,$.jsxs)(\`radialGradient\`,{id:\`nxLgPinkMist-${uid}\`,cx:\`50%\`,cy:\`50%\`,r:\`50%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,stopColor:\`#ff2a85\`,stopOpacity:0.75}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,stopColor:\`#ff2a85\`,stopOpacity:0})` +
          `]}),` +
          `(0,$.jsxs)(\`radialGradient\`,{id:\`nxLgCyanMist-${uid}\`,cx:\`50%\`,cy:\`50%\`,r:\`50%\`,children:[` +
            `(0,$.jsx)(\`stop\`,{offset:\`0%\`,stopColor:\`#22d3ee\`,stopOpacity:0.68}),` +
            `(0,$.jsx)(\`stop\`,{offset:\`100%\`,stopColor:\`#22d3ee\`,stopOpacity:0})` +
          `]})` +
        `]}),` +
        // Ambient mist, paint splatters & drips + caution hash bars
        `(0,$.jsxs)(\`g\`,{children:[` +
          `(0,$.jsx)(\`circle\`,{cx:\`32\`,cy:\`22\`,r:\`23\`,fill:\`url(#nxLgYellowMist-${uid})\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`254\`,cy:\`24\`,r:\`23\`,fill:\`url(#nxLgPinkMist-${uid})\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`236\`,cy:\`72\`,r:\`18\`,fill:\`url(#nxLgYellowMist-${uid})\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`322\`,cy:\`77\`,r:\`19\`,fill:\`url(#nxLgCyanMist-${uid})\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M177 77 L182 71 M185 77 L190 71 M193 77 L198 71 M201 77 L206 71 M209 77 L214 71 M217 77 L222 71\`,stroke:\`#ffe600\`,strokeWidth:2.6,strokeLinecap:\`square\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M19 77 V91 M24 76 V87 M27 76 V82\`,stroke:\`#ff2a85\`,strokeWidth:2.2,strokeLinecap:\`round\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M233 72 V93 M239 72 V89 M245 71 V85\`,stroke:\`#ffe600\`,strokeWidth:2.1,strokeLinecap:\`round\`}),` +
          `(0,$.jsx)(\`path\`,{d:\`M319 77 V95 M325 76 V89\`,stroke:\`#22d3ee\`,strokeWidth:2.1,strokeLinecap:\`round\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`14\`,cy:\`16\`,r:\`1.5\`,fill:\`#ffe600\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`21\`,cy:\`9\`,r:\`1.8\`,fill:\`#ffe600\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`268\`,cy:\`12\`,r:\`1.8\`,fill:\`#ff2a85\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`276\`,cy:\`19\`,r:\`1.3\`,fill:\`#ff2a85\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`20\`,cy:\`94\`,r:\`1.4\`,fill:\`#ff2a85\`}),` +
          `(0,$.jsx)(\`circle\`,{cx:\`233\`,cy:\`96\`,r:\`1.4\`,fill:\`#ffe600\`})` +
        `]}),` +
        // 1) Cyan left-down neon edge offset
        renderGlyphGroup('transform:`translate(-2.4 2.2)`,fill:`#00f0ff`,stroke:`#00f0ff`,strokeWidth:7.5,strokeLinejoin:`miter`,strokeMiterlimit:3') + `,` +
        // 2) Hot magenta right-up neon edge offset
        renderGlyphGroup('transform:`translate(2.4 -1.2)`,fill:`#ff2a85`,stroke:`#ff2a85`,strokeWidth:6.5,strokeLinejoin:`miter`,strokeMiterlimit:3') + `,` +
        // 3) Deep obsidian razor separation outline
        renderGlyphGroup('fill:`#061018`,stroke:`#061018`,strokeWidth:2.8,strokeLinejoin:`miter`,strokeMiterlimit:3') + `,` +
        // 4) Vivid electric yellow gradient body
        renderGlyphGroup(`fill:\`url(#nxLgFill-${uid})\`,stroke:\`#fff9a6\`,strokeWidth:1.05,strokeLinejoin:\`miter\`,strokeMiterlimit:3`) + `,` +
        // 5) Mechanical panel seam cuts + horizontal cyan/magenta cyber glitch slices
        `(0,$.jsx)(\`path\`,{d:\`M24 38 L36 42 M54 41 L68 36 M47 64 L58 60 M76 31 H96 M73 48 H90 M129 36 L141 34 M152 34 L166 24 M143 57 L157 60 M178 44 L188 46 M184 64 H204 M209 42 L220 44 M232 30 H253 M229 47 H250 M223 65 H244 M317 44 L327 42 M310 64 L321 62\`,stroke:\`#854d0e\`,strokeWidth:1.15,opacity:0.74}),` +
        `(0,$.jsxs)(\`g\`,{children:[` +
          `(0,$.jsx)(\`rect\`,{x:\`50\`,y:\`48.5\`,width:\`28\`,height:\`2.2\`,fill:\`#00f0ff\`,opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`101\`,y:\`37.5\`,width:\`29\`,height:\`2\`,fill:\`#00f0ff\`,opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`196\`,y:\`28.5\`,width:\`37\`,height:\`2.2\`,fill:\`#00f0ff\`,opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`255\`,y:\`46.5\`,width:\`24\`,height:\`2\`,fill:\`#00f0ff\`,opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`12\`,y:\`55.5\`,width:\`25\`,height:\`2\`,fill:\`#ff2a85\`,opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`129\`,y:\`53.5\`,width:\`29\`,height:\`2.1\`,fill:\`#ff2a85\`,opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`221\`,y:\`58.5\`,width:\`25\`,height:\`2\`,fill:\`#ff2a85\`,opacity:0.9}),` +
          `(0,$.jsx)(\`rect\`,{x:\`296\`,y:\`33.5\`,width:\`26\`,height:\`2\`,fill:\`#ff2a85\`,opacity:0.9})` +
        `]}),` +
        // 6) Crisp micro HUD corner accent brackets
        `(0,$.jsx)(\`path\`,{d:\`M4 24 V6 H24\`,stroke:\`#22d3ee\`,strokeWidth:1.6,opacity:0.85}),` +
        `(0,$.jsx)(\`path\`,{d:\`M316 94 H342 V75\`,stroke:\`#ffe600\`,strokeWidth:1.6,opacity:0.85})` +
      `]})`
    );
  };

  const hudDeskLogoOrig = '(0,$.jsx)(`span`,{className:`font-display text-xl font-bold tracking-tight text-white`,children:`NEXUS #1`})';
  if (!html.includes(hudDeskLogoOrig)) throw new Error('Missing HUD desktop logo hook');
  html = html.replace(
    hudDeskLogoOrig,
    '(0,$.jsx)(`span`,{className:`nexus-hud-logo-desk inline-flex shrink-0 items-center`,"data-nexus-letter-keep":`true`,children:' +
      hudWordmarkSvg('desk', 'nexus-hud-logo-svg-desk') +
      '})',
  );

  // DE container & Header PCB Backdrop + Logo Cyan Brackets
  const hudDeOrig = 'className:`relative flex h-full flex-col ${v?`bg-transparent [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]`:`bg-[#0b0b0e]`}`';
  if (!html.includes(hudDeOrig)) throw new Error('Missing HUD DE canvas hook');
  html = html.replace(hudDeOrig, 'className:`nexus-hud-de relative flex h-full flex-col ${v?`bg-transparent [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]`:`nexus-hud-canvas bg-[#050a0f]`}`');

  const hudPcbSvg =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 420 112`,preserveAspectRatio:`xMidYMid slice`,className:`nexus-hud-pcb-svg`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M0 16 H46 L62 32 H152 M18 32 H42 L56 46 H112 M420 14 H338 L314 38 H222 M420 40 H366 L346 60 H276 M280 8 H312 L324 20 H396`,stroke:`#22d3ee`,strokeWidth:0.9}),(0,$.jsx)(`path`,{d:`M165 18 H208 L220 30 H248`,stroke:`#fde047`,strokeWidth:0.8,opacity:0.45}),(0,$.jsx)(`circle`,{cx:`152`,cy:`32`,r:`2`,fill:`#22d3ee`}),(0,$.jsx)(`circle`,{cx:`112`,cy:`46`,r:`1.8`,fill:`#22d3ee`}),(0,$.jsx)(`circle`,{cx:`222`,cy:`38`,r:`2`,fill:`#22d3ee`}),(0,$.jsx)(`circle`,{cx:`276`,cy:`60`,r:`1.8`,fill:`#22d3ee`}),(0,$.jsx)(`circle`,{cx:`248`,cy:`30`,r:`1.8`,fill:`#fde047`,opacity:0.7})]}),';

  const hudHdrOpenOrig =
    'className:`relative z-30 shrink-0 transition-colors duration-500 ${v?``:`border-b border-zinc-800/70 bg-[#121216]`}`,style:v?{background:`linear-gradient(180deg, ${X.headerBg} 0%, rgba(0, 0, 0, 0.14) 100%)`}:void 0,children:[';
  const hudHdrOpenPatch =
    'className:`nexus-hud-header relative z-30 shrink-0 overflow-hidden transition-colors duration-500`,style:v?{background:`linear-gradient(180deg, ${X.headerBg} 0%, rgba(0, 0, 0, 0.22) 100%)`}:void 0,children:[' +
    hudPcbSvg;
  if (!html.includes(hudHdrOpenOrig)) throw new Error('Missing HUD header open hook');
  html = html.replace(hudHdrOpenOrig, hudHdrOpenPatch);

  const hudMobLogoOrig =
    '(0,$.jsx)(`h1`,{className:`truncate font-display text-xl font-bold tracking-tight text-white`,children:`NEXUS #1`})';
  const hudMobLogoPatch =
    '(0,$.jsx)(`h1`,{className:`nexus-hud-logo-wrap relative m-0 inline-flex shrink-0 items-center whitespace-nowrap leading-none`,"data-nexus-letter-keep":`true`,children:' +
    hudWordmarkSvg('mob', 'nexus-hud-logo-wordmark') +
    '})';
  if (!html.includes(hudMobLogoOrig)) throw new Error('Missing HUD mobile logo hook');
  html = html.replace(hudMobLogoOrig, hudMobLogoPatch);

  // Dual-Ring Cyan SVG Reticle for Top-Right Header Buttons (pure CSS sizing)
  const reticleSvgExpr =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 46 46`,className:`nexus-hud-reticle-svg`,fill:`none`,children:[(0,$.jsx)(`circle`,{cx:`23`,cy:`23`,r:`21`,stroke:`#22d3ee`,strokeWidth:1.1,strokeDasharray:`15 6 7 6`,opacity:0.68}),(0,$.jsx)(`circle`,{cx:`23`,cy:`23`,r:`17.5`,stroke:`#22d3ee`,strokeWidth:1.45,strokeDasharray:`24 5 18 5`}),(0,$.jsx)(`path`,{d:`M6 6 L10.5 10.5 M40 6 L35.5 10.5 M6 40 L10.5 35.5 M40 40 L35.5 35.5`,stroke:`#22d3ee`,strokeWidth:1.4,strokeLinecap:`round`}),(0,$.jsx)(`path`,{d:`M23 1 V4 M23 42 V45`,stroke:`#fde047`,strokeWidth:1.4,strokeLinecap:`round`,opacity:0.85})]})';

  const hudClockBtnOrig =
    'className:`flex shrink-0 items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountHeaderClock&&window.__NEXUS_HUB__.mountHeaderClock(el)},onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},"aria-label":`Open Clock and Music Alarms`,title:`Clock & Music Alarms`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/10`';
  const hudClockBtnPatch =
    'className:`flex shrink-0 items-center gap-1.5`,children:[(0,$.jsx)(`button`,{type:`button`,ref:el=>{el&&window.__NEXUS_HUB__&&window.__NEXUS_HUB__.mountHeaderClock&&window.__NEXUS_HUB__.mountHeaderClock(el)},onClick:()=>{window.__NEXUS_HUB__&&window.__NEXUS_HUB__.openClockModal&&window.__NEXUS_HUB__.openClockModal()},"aria-label":`Open Clock and Music Alarms`,title:`Clock & Music Alarms`,className:`nexus-hud-reticle-pill flex items-center rounded-full font-semibold text-cyan-200 transition-colors`';
  if (!html.includes(hudClockBtnOrig)) throw new Error('Missing HUD Clock button hook');
  html = html.replace(hudClockBtnOrig, hudClockBtnPatch);

  const hudRescanBtnOrig =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{lt&&lt()},"aria-label":`Rescan phone songs, tags, folders and names`,title:`Rescan Songs, Tags & Folders`,className:`flex h-10 items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10`,children:[(0,$.jsxs)(`svg`,{width:14,height:14,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`h-3.5 w-3.5 shrink-0 ${C||w?`animate-spin`:``}`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8`}),(0,$.jsx)(`path`,{d:`M21 3v5h-5`})]}),(0,$.jsx)(`span`,{className:`hidden sm:inline`,children:C||w?`Scanning`:`Rescan`})]})';
  const hudRescanBtnPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{lt&&lt()},"aria-label":`Rescan phone songs, tags, folders and names`,title:`Rescan Songs, Tags & Folders`,className:`nexus-hud-reticle nexus-hud-reticle-rescan relative flex items-center justify-center gap-1.5 rounded-full text-xs font-medium transition-colors`,style:{color:`#fde047`},children:[' +
    reticleSvgExpr.replace('nexus-hud-reticle-svg', 'nexus-hud-reticle-svg sm:hidden') +
    ',(0,$.jsxs)(`svg`,{width:15,height:15,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:2.2,strokeLinecap:`round`,strokeLinejoin:`round`,className:`relative z-10 h-4 w-4 shrink-0 ${C||w?`animate-spin`:``}`,children:[(0,$.jsx)(`path`,{d:`M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8`}),(0,$.jsx)(`path`,{d:`M21 3v5h-5`})]}),(0,$.jsx)(`span`,{className:`nexus-hud-rescan-label relative z-10 hidden sm:inline`,children:C||w?`Scanning`:`Rescan`})]})';
  if (!html.includes(hudRescanBtnOrig)) throw new Error('Missing HUD Rescan button hook');
  html = html.replace(hudRescanBtnOrig, hudRescanBtnPatch);

  const hudSearchBtnOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,title:`Search`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${an===`search`?``:`text-zinc-200 hover:bg-white/10 hover:text-white`}`,style:an===`search`?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:(0,$.jsx)(Ft,{className:`h-5 w-5`})})';
  const hudSearchBtnPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{ja(),on(e=>e===`search`?`songs`:`search`)},"aria-label":`Search tracks`,title:`Search`,className:`nexus-hud-reticle relative flex items-center justify-center rounded-full transition-colors ${an===`search`?`nexus-hud-reticle-active`:`text-cyan-200`}`,style:an===`search`?{backgroundColor:X.accentSoftBg,color:X.accentLight}:void 0,children:[' +
    reticleSvgExpr +
    ',(0,$.jsx)(Ft,{className:`relative z-10 h-4 w-4`})]})';
  if (!html.includes(hudSearchBtnOrig)) throw new Error('Missing HUD Search button hook');
  html = html.replace(hudSearchBtnOrig, hudSearchBtnPatch);

  const hudSettingsBtnOrig =
    'className:`relative flex h-10 w-10 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 hover:text-white`,children:[(0,$.jsx)(It,{className:`h-5 w-5 ${C?`animate-spin`:``}`}),';
  const hudSettingsBtnPatch =
    'className:`nexus-hud-reticle relative flex items-center justify-center rounded-full text-cyan-200 transition-colors`,children:[' +
    reticleSvgExpr +
    ',(0,$.jsx)(It,{className:`relative z-10 h-4 w-4 ${C?`animate-spin`:``}`}),';
  if (!html.includes(hudSettingsBtnOrig)) throw new Error('Missing HUD Settings button hook');
  html = html.replace(hudSettingsBtnOrig, hudSettingsBtnPatch);

  // Category Tabs Bar -> Unclipped Multi-Color Two-Layer SVG Cyber Brackets (all sizing via explicit CSS)
  const hudTabsBarOrig =
    'className:`no-scrollbar relative flex items-center gap-1 overflow-x-auto pb-2.5 ${rn?`mx-auto w-full max-w-7xl px-6`:`px-3`}`';
  const hudTabsBarPatch =
    'className:`no-scrollbar relative flex items-center gap-2 overflow-x-auto pt-1 pb-2.5 ${rn?`mx-auto w-full max-w-7xl px-6`:`px-3`}`';
  if (!html.includes(hudTabsBarOrig)) throw new Error('Missing HUD tabs bar hook');
  html = html.replace(hudTabsBarOrig, hudTabsBarPatch);

  const hudTabsSliderOrig =
    'className:`pointer-events-none absolute top-0 bottom-2.5 rounded-full shadow-sm`,style:{left:hi.left,width:hi.width,opacity:+(hi.width>0&&an!==`search`),backgroundImage:Fa,transition:`left 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)`}';
  const hudTabsSliderPatch =
    'className:`hidden`,style:{left:hi.left,width:hi.width,opacity:0}';
  if (!html.includes(hudTabsSliderOrig)) throw new Error('Missing HUD tabs slider hook');
  html = html.replace(hudTabsSliderOrig, hudTabsSliderPatch);

  const hudTabBtnFullOrig =
    'className:`relative z-10 flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm whitespace-nowrap transition-colors ${t?`font-semibold`:`font-medium text-zinc-200 hover:text-white`}`,style:t?{color:X.accentContrastText}:void 0,children:[e.icon,(0,$.jsx)(`span`,{children:e.label}),e.count!==void 0&&(0,$.jsx)(`span`,{className:`font-mono text-[11px] tabular-nums ${t?`opacity-80`:`text-zinc-400`}`,children:e.count})]';
  const hudTabBtnFullPatch =
    '"data-active":t?`true`:`false`,className:`nexus-hud-tab relative z-10 transition-transform active:scale-95`,children:[' +
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 22 40`,className:`nexus-hud-tab-cap-l`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M22 1.5 H10 L1.5 10 V23`,stroke:t?`#22d3ee`:`#ff2a85`,strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M1.5 25 V31 L9 38.5 H22`,stroke:t?`#ff2a85`:`#22d3ee`,strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M7 36 L11 32 M12 36 L16 32`,stroke:`#ff2a85`,strokeWidth:1.5,opacity:t?0.95:0.78})' +
    ']}),' +
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 22 40`,className:`nexus-hud-tab-cap-r`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M0 1.5 H12 L20.5 10 V19`,stroke:t?`#ff2a85`:`#22d3ee`,strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M20.5 21 V30 L12 38.5 H0`,stroke:t?`#22d3ee`:`#ff2a85`,strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M6 4 L10 8 M11 4 L15 8`,stroke:`#ff2a85`,strokeWidth:1.5,opacity:t?0.95:0.78})' +
    ']}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-tab-edge-t`,style:{background:t?`linear-gradient(90deg,#22d3ee,#ff2a85)`:`linear-gradient(90deg,#ff2a85,#22d3ee)`}}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-tab-edge-b`,style:{background:t?`linear-gradient(90deg,#ff2a85,#22d3ee)`:`linear-gradient(90deg,#22d3ee,#ff2a85)`}}),' +
    '(0,$.jsxs)(`span`,{"data-active":t?`true`:`false`,className:`nexus-hud-tab-inner`,style:t?{color:X.accentContrastText}:void 0,children:[' +
      'e.icon&&(0,$.jsx)(`span`,{className:t?`text-zinc-950`:`text-cyan-300`,children:e.icon}),' +
      '(0,$.jsx)(`span`,{children:e.label}),' +
      'e.count!==void 0&&(0,$.jsx)(`span`,{className:`nexus-hud-tab-count`,children:e.count}),' +
      't&&(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-tab-chev`,children:`»`})' +
    ']})' +
    ']';
  if (!html.includes(hudTabBtnFullOrig)) throw new Error('Missing HUD tab button full hook');
  html = html.replace(hudTabBtnFullOrig, hudTabBtnFullPatch);

  // Song / Audiobook Rows (EE) -> Armored Double-Layered Octagonal Neon Art Frames + Clean Active Scanner Row
  const hudEeRowOrig =
    'className:`lightweight-row flex min-h-[64px] items-center gap-2.5 px-3 py-2 transition-colors ${a?`select-none`:``} ${o||r?``:m?`hover:bg-white/10`:`hover:bg-zinc-900/60`}`,style:o?{backgroundColor:d}:r?{backgroundColor:f}:void 0,children:[';
  const hudEeRowScannerSvg =
    'r&&(0,$.jsxs)(`div`,{"aria-hidden":`true`,className:`nexus-hud-row-scan`,children:[' +
      '(0,$.jsx)(`div`,{className:`nexus-hud-row-top`}),' +
      '(0,$.jsx)(`div`,{className:`nexus-hud-row-bot`}),' +
      '(0,$.jsx)(`svg`,{viewBox:`0 0 38 68`,className:`nexus-hud-row-lcap`,fill:`none`,children:(0,$.jsx)(`path`,{d:`M6 8 V60 M11 10 V58 M16 14 V54 M22 10 V58 M28 14 V54`,stroke:`#22d3ee`,strokeWidth:0.8,strokeDasharray:`2 3`})}),' +
      '(0,$.jsxs)(`svg`,{viewBox:`0 0 98 68`,className:`nexus-hud-row-rcap`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M6 1 H44 L40 5 H10 Z`,fill:`#ffe600`}),(0,$.jsx)(`path`,{d:`M48 2 H88 L96 10 V56 L84 66 H42`,stroke:`#22d3ee`,strokeWidth:1.7}),(0,$.jsx)(`path`,{d:`M64 12 V56 M70 12 V56 M76 12 V56 M82 12 V56`,stroke:`#22d3ee`,strokeWidth:1,opacity:0.22}),(0,$.jsx)(`path`,{d:`M18 63 H40 L36 67 H14 Z`,fill:`#fde047`,opacity:0.85})]})' +
    ']}),';
  const hudEeRowPatch =
    '"data-active":r?`true`:`false`,className:`nexus-hud-row lightweight-row relative flex items-center gap-3 px-3 py-2 transition-colors ${a?`select-none`:``} ${o||r?``:m?`hover:bg-white/10`:``}`,style:o?{backgroundColor:d}:r?{backgroundColor:f}:void 0,children:[' +
    hudEeRowScannerSvg;
  if (!html.includes(hudEeRowOrig)) throw new Error('Missing HUD EE row hook');
  html = html.replace(hudEeRowOrig, hudEeRowPatch);

  // Exact Screenshot_20261215-130440_d84bb04c.png Armored Octagonal Cover Bezel SVG (pure CSS positioned via nexus-hud-art-svg)
  const hudArtBezelSvg = (activeExpr) =>
    `(0,$.jsxs)(\`svg\`,{"aria-hidden":\`true\`,viewBox:\`0 0 60 60\`,className:\`nexus-hud-art-svg\`,fill:\`none\`,children:[` +
      `(0,$.jsx)(\`path\`,{d:\`M15 6 H45 L54 15 V45 L45 54 H15 L6 45 V15 Z\`,stroke:${activeExpr}?\`#ffe600\`:\`#38f6ff\`,strokeWidth:1.3,opacity:0.95}),` +
      `(0,$.jsx)(\`path\`,{d:\`M2.5 27 V14.5 L14.5 2.5 H32\`,stroke:${activeExpr}?\`#fff59d\`:\`#7cfaff\`,strokeWidth:3.1,strokeLinecap:\`round\`,strokeLinejoin:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M32 2.5 L34.5 4.2 H45.5 L55.8 14.5 V22\`,stroke:${activeExpr}?\`#ffe600\`:\`#38f6ff\`,strokeWidth:1.75,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M57.5 33 V45.5 L45.5 57.5 H28\`,stroke:${activeExpr}?\`#fff59d\`:\`#7cfaff\`,strokeWidth:3.1,strokeLinecap:\`round\`,strokeLinejoin:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M28 57.5 L25.5 55.8 H14.5 L4.2 45.5 V38\`,stroke:${activeExpr}?\`#ffe600\`:\`#38f6ff\`,strokeWidth:1.75,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M57.5 23.5 V28.5\`,stroke:${activeExpr}?\`#ffe600\`:\`#38f6ff\`,strokeWidth:2,strokeLinecap:\`round\`})` +
    `]})`;

  const hudEeArtOrig =
    '(0,$.jsxs)(`div`,{className:`relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-zinc-900/80 shadow-sm`,children:[!h&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 ${r?`opacity-30`:`text-zinc-500`}`,style:r?{color:s}:void 0}),r&&(0,$.jsxs)(`span`,{"aria-hidden":`true`,className:`absolute inset-0 flex items-end justify-center gap-[3px] bg-black/45 pb-2.5`,children:[(0,$.jsx)(`span`,{className:`w-[3px] rounded-full ${i?`h-4 eq-bar-1`:`h-2 opacity-80`}`,style:{backgroundColor:s}}),(0,$.jsx)(`span`,{className:`w-[3px] rounded-full ${i?`h-5 eq-bar-2`:`h-3.5 opacity-80`}`,style:{backgroundColor:c}}),(0,$.jsx)(`span`,{className:`w-[3px] rounded-full ${i?`h-3.5 eq-bar-3`:`h-1.5 opacity-80`}`,style:{backgroundColor:l}})]})]})';
  const hudEeArtPatch =
    '(0,$.jsxs)(`div`,{"data-active":r?`true`:`false`,className:`nexus-hud-art-box relative z-10 h-12 w-12 shrink-0`,children:[' +
      '(0,$.jsxs)(`div`,{"data-active":r?`true`:`false`,className:`nexus-hud-art`,children:[!h&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,loading:`lazy`,decoding:`async`,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 ${r?`opacity-20`:``}`,style:r?{color:s}:{color:`rgba(103,232,249,0.8)`}}),r&&(0,$.jsxs)(`span`,{"aria-hidden":`true`,className:`nexus-hud-eq-wrap`,children:[(0,$.jsx)(`span`,{className:`nexus-hud-eq-bar ${i?`nexus-hud-eq-1 eq-bar-1`:`nexus-hud-eq-1-idle`}`,style:{background:`linear-gradient(180deg,#fff9c4,#ffe600)`}}),(0,$.jsx)(`span`,{className:`nexus-hud-eq-bar ${i?`nexus-hud-eq-2 eq-bar-2`:`nexus-hud-eq-2-idle`}`,style:{background:`linear-gradient(180deg,#fff9c4,#ffe600)`}}),(0,$.jsx)(`span`,{className:`nexus-hud-eq-bar ${i?`nexus-hud-eq-3 eq-bar-3`:`nexus-hud-eq-3-idle`}`,style:{background:`linear-gradient(180deg,#fde047,#f59e0b)`}})]})]}),' +
      hudArtBezelSvg('r') +
    ']})';
  if (!html.includes(hudEeArtOrig)) throw new Error('Missing HUD EE artwork hook');
  html = html.replace(hudEeArtOrig, hudEeArtPatch);

  // Also apply armored cyan octagonal frame to Queue song thumbnails
  const hudQueueArtOrig =
    '(0,$.jsx)(`div`,{className:`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900`,children:!ir&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-4 w-4 text-zinc-500`})})';
  const hudQueueArtPatch =
    '(0,$.jsxs)(`div`,{className:`nexus-hud-art-box relative h-10 w-10 shrink-0`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-art`,children:!ir&&t.coverUrl?(0,$.jsx)(`img`,{src:t.coverUrl,alt:t.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-4 w-4`,style:{color:`rgba(103,232,249,0.8)`}})}),' +
    hudArtBezelSvg('!1') +
    ']})';
  if (html.includes(hudQueueArtOrig)) {
    html = html.split(hudQueueArtOrig).join(hudQueueArtPatch);
  }

  const hudEeTitleOrig =
    'className:`truncate text-[15px] font-semibold ${r||o?``:`text-white`}`,style:r||o?{color:s}:void 0';
  const hudEeTitlePatch =
    'className:`nexus-hud-row-title truncate text-[15px] font-semibold ${r||o?`text-white`:``}`,style:o&&!r?{color:s}:void 0';
  if (!html.includes(hudEeTitleOrig)) throw new Error('Missing HUD EE title hook');
  html = html.replace(hudEeTitleOrig, hudEeTitlePatch);

  // Mobile Mini-Player Bar inside DE -> Multi-Color Chamfered SVG Frame + Gold/Cyan Concentric Octagonal Art Shield + Octagonal Gold Play Button
  const hudMiniWrapOrig =
    'className:`pointer-events-auto mx-auto flex max-w-3xl items-center justify-between gap-2 rounded-2xl border px-3 py-2 shadow-2xl transition-colors duration-300`,style:{backgroundColor:Z.miniBg,borderColor:v?X.accentBorder:Z.subtleBorder,color:Z.text},children:[';
  const hudMiniFrameChildren =
    '(0,$.jsx)(`div`,{"aria-hidden":`true`,className:`nexus-hud-mini-bg`,style:v?{background:`rgba(6, 16, 26, 0.92)`}:void 0}),' +
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 128 68`,className:`nexus-hud-mini-rcap`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M0 3 H68 L74 8 H108 L124 20 V50 L110 65 H0`,stroke:`#ffe600`,strokeWidth:1.8}),' +
      '(0,$.jsx)(`path`,{d:`M86 1 H114 L127 14 V40`,stroke:`#22d3ee`,strokeWidth:1.6}),' +
      '(0,$.jsx)(`path`,{d:`M127 44 V56 L114 67 H72`,stroke:`#ff2a85`,strokeWidth:1.7}),' +
      '(0,$.jsx)(`path`,{d:`M44 65 L50 59 M51 65 L57 59 M58 65 L64 59 M65 65 L71 59 M66 3 L71 8 M73 3 L78 8`,stroke:`#ff2a85`,strokeWidth:1.7})' +
    ']}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-mini-rail-t`}),' +
    '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-mini-rail-b`}),';
  const hudMiniWrapPatch =
    'className:`nexus-hud-mini pointer-events-auto relative mx-auto flex max-w-3xl items-center justify-between gap-2.5 px-3 py-2 transition-colors duration-300`,style:{color:Z.text},children:[' +
    hudMiniFrameChildren;
  if (!html.includes(hudMiniWrapOrig)) throw new Error('Missing HUD mobile mini-player hook');
  html = html.replace(hudMiniWrapOrig, hudMiniWrapPatch);

  const hudMiniArtShieldSvg = () =>
    `(0,$.jsxs)(\`svg\`,{"aria-hidden":\`true\`,viewBox:\`0 0 60 60\`,className:\`nexus-hud-art-svg\`,fill:\`none\`,children:[` +
      `(0,$.jsx)(\`path\`,{d:\`M15 6.5 H45 L53.5 15 V45 L45 53.5 H15 L6.5 45 V15 Z\`,stroke:\`#fde047\`,strokeWidth:1.4,opacity:0.95}),` +
      `(0,$.jsx)(\`path\`,{d:\`M30 2.5 H14 L2.5 14 V46 L14 57.5 H30\`,stroke:\`#ffe600\`,strokeWidth:3.1,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M22 2.5 H14 L2.5 14 V38\`,stroke:\`#fff59d\`,strokeWidth:3.4,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M0.8 20 V40\`,stroke:\`#ffe600\`,strokeWidth:1.6,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M31 2.8 H46 L57.2 14 V46 L46 57.2 H31\`,stroke:\`#38f6ff\`,strokeWidth:2.4,strokeLinecap:\`round\`}),` +
      `(0,$.jsx)(\`path\`,{d:\`M42 4 L56 18 M56 42 L42 56\`,stroke:\`#8ef9ff\`,strokeWidth:2.8,strokeLinecap:\`round\`})` +
    `]})`;

  const hudMiniLeftBtnOrig =
    'onClick:()=>{Xn(!0),qn(!0)},className:`flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none`,children:[(0,$.jsx)(`div`,{className:`flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border`,style:{borderColor:Z.subtleBorder,backgroundColor:Z.bgSecondary},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 opacity-70`})})';
  const hudMiniLeftBtnPatch =
    'onClick:()=>{Xn(!0),qn(!0)},className:`relative z-20 flex min-w-0 flex-1 items-center gap-3.5 text-left focus:outline-none`,children:[(0,$.jsxs)(`div`,{"data-active":`true`,className:`nexus-hud-art-box relative h-12 w-12 shrink-0`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-art`,style:{backgroundColor:`#0a1520`,color:`#ffe600`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5`})}),' +
    hudMiniArtShieldSvg() +
    ']})';
  if (!html.includes(hudMiniLeftBtnOrig)) throw new Error('Missing HUD mini artwork hook');
  html = html.replace(hudMiniLeftBtnOrig, hudMiniLeftBtnPatch);

  // Desktop Mini-Player Artwork Shield
  const hudDeskMiniArtOrig =
    '(0,$.jsx)(`div`,{className:`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border`,style:{borderColor:Z.subtleBorder,backgroundColor:Z.bgSecondary},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5 opacity-70`})})';
  const hudDeskMiniArtPatch =
    '(0,$.jsxs)(`div`,{"data-active":`true`,className:`nexus-hud-art-box relative h-12 w-12 shrink-0`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-art`,style:{backgroundColor:`#0a1520`,color:`#ffe600`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsx)(_t,{className:`h-5 w-5`})}),' +
    hudMiniArtShieldSvg() +
    ']})';
  if (html.includes(hudDeskMiniArtOrig)) {
    html = html.replace(hudDeskMiniArtOrig, hudDeskMiniArtPatch);
  }

  // Replace BOTH desktop & mobile mini-player metadata stacks so album/kicker + title + artist match the HUD
  const hudMiniMetaOrig =
    '(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[(0,$.jsx)(`p`,{className:`truncate text-sm font-semibold`,style:{color:Z.text},children:oa.title}),(0,$.jsx)(`p`,{className:`truncate text-xs`,style:{color:Z.mutedText},children:oa.artist})]})';
  const hudMiniMetaPatch =
    '(0,$.jsxs)(`div`,{className:`min-w-0 flex-1`,children:[oa.album&&(0,$.jsx)(`p`,{className:`nexus-hud-mini-album truncate font-mono`,children:oa.album}),(0,$.jsx)(`p`,{className:`nexus-hud-mini-title truncate`,style:{color:Z.text},children:oa.title}),(0,$.jsx)(`p`,{className:`nexus-hud-mini-artist truncate`,style:{color:Z.mutedText},children:oa.artist})]})';
  if (!html.includes(hudMiniMetaOrig)) throw new Error('Missing HUD mini metadata hook');
  html = html.split(hudMiniMetaOrig).join(hudMiniMetaPatch);

  const hudMiniCtrlOrig =
    'className:`flex shrink-0 items-center gap-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,className:`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:h===`off`?Z.mutedText:X.accentLight}';
  const hudMiniCtrlPatch =
    'className:`relative z-20 flex shrink-0 items-center gap-1.5`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,className:`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:h===`off`?Z.mutedText:`#fde047`}';
  if (!html.includes(hudMiniCtrlOrig)) throw new Error('Missing HUD mini controls hook');
  html = html.replace(hudMiniCtrlOrig, hudMiniCtrlPatch);

  const hudMiniPlayOrig =
    '(0,$.jsx)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`flex h-11 w-11 items-center justify-center rounded-full shadow-md transition-transform active:scale-95`,style:{backgroundColor:X.accent,color:X.accentContrastText},children:d?(0,$.jsx)(xt,{className:`h-5 w-5`}):(0,$.jsx)(Tt,{className:`ml-0.5 h-5 w-5`})})';
  const hudMiniPlayPatch =
    '(0,$.jsxs)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`nexus-hud-play relative flex h-11 w-11 items-center justify-center transition-transform active:scale-95`,children:[' +
      '(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-play-core`}),' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 48 48`,className:`nexus-hud-play-svg`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M12 2 H36 L46 12 V36 L36 46 H12 L2 36 V12 Z`,stroke:`#ffe600`,strokeWidth:1.6}),' +
        '(0,$.jsx)(`path`,{d:`M14 5.5 H34 L42.5 14 V34 L34 42.5 H14 L5.5 34 V14 Z`,stroke:`#fde047`,strokeWidth:1.2,opacity:0.85})' +
      ']}),' +
      '(0,$.jsx)(`span`,{className:`relative z-10 flex items-center justify-center`,style:{color:`#fde047`},children:d?(0,$.jsx)(xt,{className:`h-5 w-5`}):(0,$.jsx)(Tt,{className:`ml-0.5 h-5 w-5`})})' +
    ']})';
  if (!html.includes(hudMiniPlayOrig)) throw new Error('Missing HUD mini play hook');
  html = html.replace(hudMiniPlayOrig, hudMiniPlayPatch);

  // Desktop Mini-Player inside DE
  const hudDeskMiniOrig =
    'className:`fixed bottom-0 left-60 right-0 z-30 grid h-20 grid-cols-12 items-center gap-4 border-t px-6 backdrop-blur-xl transition-colors duration-300 ${Kn?`pointer-events-none opacity-0`:``}`,style:{backgroundColor:Z.miniBg,borderColor:v?X.accentBorder:Z.subtleBorder,color:Z.text}';
  const hudDeskMiniPatch =
    'className:`nexus-hud-desk-mini fixed bottom-0 left-60 right-0 z-30 grid h-20 grid-cols-12 items-center gap-4 border-t px-6 backdrop-blur-xl transition-colors duration-300 ${Kn?`pointer-events-none opacity-0`:``}`,style:{backgroundColor:Z.miniBg,borderColor:v?X.accentBorder:`rgba(34,211,238,0.45)`,color:Z.text}';
  if (!html.includes(hudDeskMiniOrig)) throw new Error('Missing HUD desktop mini hook');
  html = html.replace(hudDeskMiniOrig, hudDeskMiniPatch);

  // Sculpted Angled V-Bevel Bottom Navigation Console (Audio, PDFs, Files, Wallpapers)
  const hudBottomNavOrig =
    '(0,$.jsx)(`nav`,{"aria-label":`Primary workspaces`,className:`relative z-30 grid nexus-bottom-nav shrink-0 grid-cols-4 border-t border-zinc-800/80 transition-colors duration-200 ${ci?``:si?`bg-black/75`:`bg-[#09090b]`}`,style:ci?{backgroundColor:ci.navBg,borderColor:ci.subtleBorder}:void 0,children:oi.map(e=>{let t=f===e.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>p(e.id),className:`flex flex-col items-center justify-center gap-0.5 transition-colors ${t?ci?``:`text-[#5ea3ff]`:`text-zinc-400 hover:text-zinc-200`}`,style:t&&ci?{color:ci.accentLight}:void 0,children:[e.icon,(0,$.jsx)(`span`,{className:`text-[10px] font-medium tracking-tight`,children:e.label})]},e.id)})})';
  const hudBottomNavPatch =
    '(0,$.jsxs)(`nav`,{"aria-label":`Primary workspaces`,className:`nexus-hud-bottom-nav relative z-30 grid nexus-bottom-nav shrink-0 grid-cols-4 transition-colors duration-200 ${ci?``:si?`bg-black/75`:``}`,style:ci?{backgroundColor:ci.navBg}:void 0,children:[' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 400 56`,preserveAspectRatio:`none`,className:`pointer-events-none absolute inset-0 h-full w-full`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M0 3 H88 L106 13 H294 L312 3 H400 V56 H0 Z`,fill:si?`rgba(3,9,15,0.72)`:`rgba(7,21,34,0.96)`}),' +
        '(0,$.jsx)(`path`,{d:`M0 3 H88 L106 13 H294 L312 3 H400`,stroke:`#22d3ee`,strokeWidth:1.6,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M94 6 L106 56 M200 13 V56 M306 6 L294 56`,stroke:`rgba(34,211,238,0.28)`,strokeWidth:1.1,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:f===`audio`?`M2 3 H87 L98 9`:f===`pdfs`?`M108 13 H198`:f===`files`?`M202 13 H292`:`M302 9 L313 3 H398`,stroke:`#ffe600`,strokeWidth:2.6,vectorEffect:`non-scaling-stroke`})' +
      ']}),' +
      'oi.map((e,idx)=>{let t=f===e.id;return(0,$.jsxs)(`button`,{type:`button`,onClick:()=>p(e.id),"data-active":t?`true`:`false`,className:`nexus-hud-nav-btn relative z-10 flex flex-col items-center justify-center gap-0.5 ${idx===1||idx===2?`nexus-hud-nav-mid`:``} transition-colors`,style:t&&ci?{color:ci.accentLight}:void 0,children:[e.icon,(0,$.jsx)(`span`,{className:`text-[10px] font-semibold tracking-tight`,children:e.label})]},e.id)})' +
    ']})';
  if (!html.includes(hudBottomNavOrig)) throw new Error('Missing HUD bottom nav hook');
  html = html.replace(hudBottomNavOrig, hudBottomNavPatch);

  // 55. Cyber-HUD Now Playing (Standard Card, Full-Screen Artwork, Desktop Studio & Cyber Diamond Seekbar)
  const ctSliderOrig =
    'className:`steady-drag relative flex h-11 w-full cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-md`,children:[(0,$.jsx)(`div`,{className:`relative h-1.5 w-full overflow-hidden rounded-full ${s}`,style:c,children:(0,$.jsx)(`div`,{className:`h-full rounded-full`,style:{width:`${g}%`,backgroundColor:o}})}),(0,$.jsx)(`div`,{className:`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md will-change-transform`,style:{left:`${g}%`,backgroundColor:o,borderColor:l,transform:f?`translate(-50%, -50%) scale(1.15)`:`translate(-50%, -50%) scale(1)`}})]';
  const ctSliderPatch =
    'className:`steady-drag nexus-hud-seek-focus relative flex h-11 w-full cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 rounded-md`,children:u===`Seek audio position`?[' +
      '(0,$.jsxs)(`div`,{className:`nexus-hud-seek-rail`,children:[' +
        '(0,$.jsx)(`div`,{className:`nexus-hud-seek-cyan`}),' +
        '(0,$.jsx)(`div`,{className:`nexus-hud-seek-gold`,style:{width:`${g}%`}})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`nexus-hud-seek-thumb`,style:{left:`${g}%`,transform:f?`translate(-50%, -50%) scale(1.16)`:`translate(-50%, -50%) scale(1)`},children:[' +
        '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 28 28`,className:`nexus-hud-seek-thumb-svg`,fill:`none`,children:[' +
          '(0,$.jsx)(`polygon`,{points:`14,2 26,14 14,26 2,14`,stroke:`#22d3ee`,strokeWidth:1.6,fill:`rgba(6,16,26,0.92)`}),' +
          '(0,$.jsx)(`path`,{d:`M7 9 L14 2 L21 9 M21 19 L14 26 L7 19`,stroke:`#ffe600`,strokeWidth:1.8,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
          '(0,$.jsx)(`polygon`,{points:`14,8 20,14 14,20 8,14`,fill:`#ffe600`,stroke:`#fff9a6`,strokeWidth:1})' +
        ']})' +
      ']})' +
    ']:[(0,$.jsx)(`div`,{className:`relative h-1.5 w-full overflow-hidden rounded-full ${s}`,style:c,children:(0,$.jsx)(`div`,{className:`h-full rounded-full`,style:{width:`${g}%`,backgroundColor:o}})}),(0,$.jsx)(`div`,{className:`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md will-change-transform`,style:{left:`${g}%`,backgroundColor:o,borderColor:l,transform:f?`translate(-50%, -50%) scale(1.15)`:`translate(-50%, -50%) scale(1)`}})]';
  if (!html.includes(ctSliderOrig)) throw new Error('Missing CT slider hook');
  html = html.replace(ctSliderOrig, ctSliderPatch);

  // Corner-bracket tag helper (used for [ NOW PLAYING ] and [ ▶ NEXUS #1 ])
  const hudBracketSvg =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 120 28`,preserveAspectRatio:`none`,className:`nexus-hud-bracket-svg`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M9 1.5 H2.5 V26.5 H9`,stroke:`#ffe600`,strokeWidth:1.6,vectorEffect:`non-scaling-stroke`}),' +
      '(0,$.jsx)(`path`,{d:`M111 1.5 H117.5 V26.5 H111`,stroke:`#ffe600`,strokeWidth:1.6,vectorEffect:`non-scaling-stroke`})' +
    ']})';

  // Full-Screen Artwork Bezel SVG (Right Panel)
  const hudFsPerimeterSvg =
    '(0,$.jsxs)(`div`,{"aria-hidden":`true`,className:`nexus-hud-fs-frame`,children:[' +
      '(0,$.jsxs)(`svg`,{viewBox:`0 0 360 760`,preserveAspectRatio:`none`,className:`nexus-hud-fs-svg`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M26 12 H108 L118 18 H242 L252 12 H334 L348 26 V150`,stroke:`#ffe600`,strokeWidth:2.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M26 12 L12 26 V150`,stroke:`#ffe600`,strokeWidth:2.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M12 162 V336 L18 350 V488 L12 502 V734 L26 748 H94`,stroke:`#ffe600`,strokeWidth:1.9,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M348 162 V336 L342 350 V488 L348 502 V734 L334 748 H266`,stroke:`#ffe600`,strokeWidth:1.9,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M116 748 H244`,stroke:`rgba(255,230,0,0.45)`,strokeWidth:1.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M220 9 V15 M226 9 V15 M232 9 V15`,stroke:`#ffe600`,strokeWidth:1.6,vectorEffect:`non-scaling-stroke`})' +
      ']}),' +
      '(0,$.jsx)(`svg`,{viewBox:`0 0 40 40`,className:`nexus-hud-fs-cross nexus-hud-fs-cross-tr`,fill:`none`,children:(0,$.jsx)(`path`,{d:`M20 4 V14 M20 26 V36 M4 20 H14 M26 20 H36 M20 12 A8 8 0 1 1 19.9 12`,stroke:`#22d3ee`,strokeWidth:1})}),' +
      '(0,$.jsx)(`svg`,{viewBox:`0 0 40 40`,className:`nexus-hud-fs-cross nexus-hud-fs-cross-ml`,fill:`none`,children:(0,$.jsx)(`path`,{d:`M20 4 V14 M20 26 V36 M4 20 H14 M26 20 H36 M20 12 A8 8 0 1 1 19.9 12`,stroke:`#ff2a85`,strokeWidth:1})})' +
    ']}),';

  // Mobile Card Container Class & Background
  const hudNpSheetOrig =
    ':`relative flex h-[97dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-black shadow-2xl will-change-transform sm:mx-auto sm:mb-4 sm:h-[93dvh] sm:max-w-lg sm:rounded-3xl`,style:{backgroundColor:rn?Z.bg:Jn?`#050507`:Z.bg,';
  const hudNpSheetPatch =
    ':`relative flex h-[97dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-black shadow-2xl will-change-transform sm:mx-auto sm:mb-4 sm:h-[93dvh] sm:max-w-lg sm:rounded-3xl ${!rn&&!Jn?`nexus-hud-np-sheet`:``}`,style:{backgroundColor:rn?Z.bg:Jn?`#050a0f`:`#050a0f`,';
  if (!html.includes(hudNpSheetOrig)) throw new Error('Missing NowPlaying sheet wrapper hook');
  html = html.replace(hudNpSheetOrig, hudNpSheetPatch);

  // Full-Screen Artwork Mode (Jn?)
  const hudFsOrig =
    'Jn?(()=>{let e=(oa.album&&oa.album!==`<unknown>`?oa.album:``)||aa.folderPath.split(`/`).pop()||``;return(0,$.jsxs)(`div`,{className:`relative flex flex-1 flex-col overflow-hidden bg-zinc-950 text-white select-none`,children:[!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`absolute inset-0 h-full w-full object-cover select-none`}):(0,$.jsx)(`div`,{className:`absolute inset-0 flex items-center justify-center bg-gradient-to-b from-zinc-900 via-[#0d0d12] to-black`,children:(0,$.jsx)(_t,{className:`h-24 w-24 text-zinc-700/60`})}),(0,$.jsx)(`div`,{"aria-hidden":`true`,className:`pointer-events-none absolute inset-0 bg-gradient-to-b from-black/55 via-black/25 to-black/80`}),(0,$.jsxs)(`div`,{onClick:()=>{er?tr(!1):Qn||Xn(e=>!e)},className:`relative z-10 flex flex-1 flex-col justify-between px-5 pt-5 pb-6`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between transition-opacity duration-200 ${Yn?`opacity-100`:`opacity-85`}`,children:[(0,$.jsx)(`span`,{}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||uo(!1)},"aria-label":`Switch to card layout`,title:`Card Player`,className:`flex h-11 w-11 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ht,{className:`h-5 w-5 drop-shadow`})})]}),(0,$.jsx)(`div`,{className:`min-h-[120px] flex-1`}),(0,$.jsxs)(`div`,{className:`space-y-5 transition-opacity duration-200 ${Yn?`opacity-100`:`pointer-events-none opacity-0`}`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.max(0,f-10))},"aria-label":`Rewind 10 seconds`,className:`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(kt,{className:`h-6 w-6 fill-white drop-shadow`})}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-center`,children:[(0,$.jsx)(`h2`,{className:`line-clamp-2 text-[19px] font-bold leading-snug tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]`,children:oa.title}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-sm font-medium text-white/85 drop-shadow`,children:oa.artist||`<unknown>`}),e&&(0,$.jsx)(`p`,{className:`mt-0.5 truncate text-xs text-white/75 drop-shadow`,children:e})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.min(sa||f+10,f+10))},"aria-label":`Forward 10 seconds`,className:`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(Re,{className:`h-6 w-6 fill-white drop-shadow`})})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,onClick:e=>e.stopPropagation(),onPointerDown:e=>e.stopPropagation(),className:`flex items-center gap-3 ${Qn?`pointer-events-none opacity-50`:``}`,children:[(0,$.jsx)(`span`,{className:`w-11 shrink-0 text-left font-mono text-xs font-medium text-white/90 tabular-nums drop-shadow`,children:n9(f)}),(0,$.jsx)(`div`,{className:`min-w-0 flex-1`,children:(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:e=>{Qn||B(e)},accentColor:`#ffffff`,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:`rgba(255, 255, 255, 0.28)`},thumbBorderColor:`#ffffff`,ariaLabel:`Seek audio position`})}),(0,$.jsx)(`span`,{className:`w-11 shrink-0 text-right font-mono text-xs font-medium text-white/90 tabular-nums drop-shadow`,children:n9(sa)})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between px-2 pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||pe(aa.id)},"aria-label":`Toggle favorite`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)($e,{className:`h-6 w-6 drop-shadow ${oa.isFavorite?`fill-rose-500 text-rose-500`:`text-white/90`}`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||se()},"aria-label":`Previous track`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-white drop-shadow`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||oe()},"aria-label":d?`Pause`:`Play`,className:`flex h-16 w-16 items-center justify-center rounded-full text-white transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-45`:``}`,children:d?(0,$.jsx)(xt,{className:`h-10 w-10 fill-white drop-shadow-lg`}):(0,$.jsx)(Tt,{className:`ml-1 h-10 w-10 fill-white drop-shadow-lg`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||ce()},"aria-label":`Next track`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-white drop-shadow`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||Un([aa.id])},"aria-label":`Add to playlist`,title:`Add to Playlist`,className:`flex h-12 w-12 items-center justify-center rounded-full text-white/90 hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,children:(0,$.jsx)(ct,{className:`h-6 w-6 drop-shadow`})})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`relative flex items-center justify-between pt-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),$n(e=>!e)},"aria-label":Qn?`Unlock touch controls`:`Lock touch controls`,title:Qn?`Tap to unlock controls`:`Lock screen controls`,className:`flex h-11 items-center gap-2 rounded-full px-3 transition-colors hover:bg-white/10 active:scale-90 ${Qn?`bg-amber-400/20 text-amber-300`:`text-white/80`}`,children:[Qn?(0,$.jsx)(ut,{className:`h-5 w-5`}):(0,$.jsx)(dt,{className:`h-5 w-5`}),Qn&&(0,$.jsx)(`span`,{className:`text-xs font-semibold`,children:`Locked · Tap to unlock`})]}),(0,$.jsxs)(`div`,{className:`relative`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Qn||tr(e=>!e)},className:`flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white ${Qn?`opacity-40`:``}`,children:[(0,$.jsx)(Tt,{className:`h-3.5 w-3.5 fill-current`}),(0,$.jsx)(`span`,{children:`NEXUS #1`})]})';
  const hudFsPatch =
    'Jn?(()=>{let e=(oa.album&&oa.album!==`<unknown>`?oa.album:``)||aa.folderPath.split(`/`).pop()||``;return(0,$.jsxs)(`div`,{className:`relative flex flex-1 flex-col overflow-hidden bg-zinc-950 text-white select-none`,children:[!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`absolute inset-0 h-full w-full object-cover select-none`}):(0,$.jsx)(`div`,{className:`absolute inset-0 flex items-center justify-center bg-gradient-to-b from-zinc-900 via-[#0d0d12] to-black`,children:(0,$.jsx)(_t,{className:`h-24 w-24 text-zinc-700/60`})}),(0,$.jsx)(`div`,{"aria-hidden":`true`,className:`pointer-events-none absolute inset-0 bg-gradient-to-b from-black/50 via-black/15 to-black/85`}),' +
    hudFsPerimeterSvg +
    '(0,$.jsxs)(`div`,{onClick:()=>{er?tr(!1):Qn||Xn(e=>!e)},className:`relative z-10 flex flex-1 flex-col justify-between px-5 pt-5 pb-6`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between transition-opacity duration-200 ${Yn?`opacity-100`:`opacity-85`}`,children:[(0,$.jsx)(`span`,{}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||uo(!1)},"aria-label":`Switch to card layout`,title:`Card Player`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10 ${Qn?`opacity-40`:``}`,style:{color:`#22d3ee`},children:(0,$.jsx)(ht,{className:`h-5 w-5 drop-shadow`})})]}),(0,$.jsx)(`div`,{className:`min-h-[120px] flex-1`}),(0,$.jsxs)(`div`,{className:`space-y-5 transition-opacity duration-200 ${Yn?`opacity-100`:`pointer-events-none opacity-0`}`,children:[(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between gap-2`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.max(0,f-10))},"aria-label":`Rewind 10 seconds`,className:`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,style:{color:`#22d3ee`},children:(0,$.jsx)(kt,{className:`h-6 w-6 fill-current drop-shadow`})}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-center`,children:[(0,$.jsx)(`h2`,{className:`line-clamp-2 text-[19px] font-bold leading-snug tracking-tight`,style:{color:`#fde047`,textShadow:`0 2px 12px rgba(0,0,0,0.92)`},children:oa.title}),(0,$.jsx)(`p`,{className:`mt-1 truncate text-sm font-semibold`,style:{color:`#22d3ee`,textShadow:`0 1px 8px rgba(0,0,0,0.85)`},children:oa.artist||`<unknown>`}),e&&(0,$.jsx)(`p`,{className:`mt-0.5 truncate text-xs font-semibold uppercase tracking-wider`,style:{color:`#ff2a85`,textShadow:`0 1px 8px rgba(0,0,0,0.9)`},children:e})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||B(Math.min(sa||f+10,f+10))},"aria-label":`Forward 10 seconds`,className:`flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-transform hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,style:{color:`#22d3ee`},children:(0,$.jsx)(Re,{className:`h-6 w-6 fill-current drop-shadow`})})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,onClick:e=>e.stopPropagation(),onPointerDown:e=>e.stopPropagation(),className:`flex items-center gap-3 ${Qn?`pointer-events-none opacity-50`:``}`,children:[(0,$.jsx)(`span`,{className:`w-11 shrink-0 text-left font-mono text-xs font-semibold tabular-nums`,style:{color:`#fde047`,textShadow:`0 1px 6px rgba(0,0,0,0.9)`},children:n9(f)}),(0,$.jsx)(`div`,{className:`min-w-0 flex-1`,children:(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:e=>{Qn||B(e)},accentColor:`#ffe600`,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:`rgba(34, 211, 238, 0.28)`},thumbBorderColor:`#ffe600`,ariaLabel:`Seek audio position`})}),(0,$.jsx)(`span`,{className:`w-11 shrink-0 text-right font-mono text-xs font-semibold tabular-nums`,style:{color:`#fde047`,textShadow:`0 1px 6px rgba(0,0,0,0.9)`},children:n9(sa)})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`flex items-center justify-between px-2 pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||pe(aa.id)},"aria-label":`Toggle favorite`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,style:{color:oa.isFavorite?`#ff2a85`:`#22d3ee`},children:(0,$.jsx)($e,{className:`h-6 w-6 drop-shadow ${oa.isFavorite?`fill-rose-500`:``}`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||se()},"aria-label":`Previous track`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,style:{color:`#ffe600`},children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-current drop-shadow`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Qn||oe()},"aria-label":d?`Pause`:`Play`,className:`nexus-hud-fs-play relative flex h-16 w-16 items-center justify-center transition-transform active:scale-90 ${Qn?`opacity-45`:``}`,children:[(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-fs-play-core`}),(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 68 68`,className:`nexus-hud-fs-play-svg`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M18 3 H50 L65 18 V50 L50 65 H18 L3 50 V18 Z`,stroke:`#ffe600`,strokeWidth:2.2}),(0,$.jsx)(`path`,{d:`M20 7 H48 L61 20 V48 L48 61 H20 L7 48 V20 Z`,stroke:`#fde047`,strokeWidth:1.2,opacity:0.75})]}),(0,$.jsx)(`span`,{className:`relative z-10 flex items-center justify-center`,style:{color:`#ffe600`},children:d?(0,$.jsx)(xt,{className:`h-8 w-8 fill-current`}):(0,$.jsx)(Tt,{className:`ml-1 h-8 w-8 fill-current`})})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||ce()},"aria-label":`Next track`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,style:{color:`#ffe600`},children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-current drop-shadow`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Qn||Un([aa.id])},"aria-label":`Add to playlist`,title:`Add to Playlist`,className:`flex h-12 w-12 items-center justify-center rounded-full hover:bg-white/10 active:scale-90 ${Qn?`opacity-40`:``}`,style:{color:`#22d3ee`},children:(0,$.jsx)(ct,{className:`h-6 w-6 drop-shadow`})})]}),(0,$.jsxs)(`div`,{onClick:e=>e.stopPropagation(),className:`relative flex items-center justify-between pt-2`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{tr(!1),$n(e=>!e)},"aria-label":Qn?`Unlock touch controls`:`Lock touch controls`,title:Qn?`Tap to unlock controls`:`Lock screen controls`,className:`flex h-11 items-center gap-2 rounded-full px-3 transition-colors hover:bg-white/10 active:scale-90`,style:Qn?{backgroundColor:`rgba(250,204,21,0.22)`,color:`#fde047`}:{color:`#22d3ee`},children:[Qn?(0,$.jsx)(ut,{className:`h-5 w-5`}):(0,$.jsx)(dt,{className:`h-5 w-5`}),Qn&&(0,$.jsx)(`span`,{className:`text-xs font-semibold`,children:`Locked · Tap to unlock`})]}),(0,$.jsxs)(`div`,{className:`relative`,children:[(0,$.jsxs)(`button`,{type:`button`,onClick:()=>{Qn||tr(e=>!e)},className:`nexus-hud-bracket-tag relative inline-flex h-9 items-center gap-1.5 px-3 text-xs font-bold tracking-wide transition-colors hover:bg-white/10 ${Qn?`opacity-40`:``}`,style:{color:`#fde047`,background:`rgba(6,15,24,0.68)`},children:[hudBracketSvg,(0,$.jsx)(Tt,{className:`relative z-10 h-3.5 w-3.5 fill-current`,style:{color:`#ffe600`}}),(0,$.jsx)(`span`,{className:`relative z-10`,children:`NEXUS #1`})]})';
  if (!html.includes(hudFsOrig)) throw new Error('Missing Fullscreen NowPlaying hook');
  html = html.replace(hudFsOrig, hudFsPatch);

  // Standard Mobile Card Now Playing (!rn && !Jn, Left Panel)
  const hudCardTopOrig =
    'className:`shrink-0 pt-2.5 pb-1`,children:[(0,$.jsx)(`div`,{className:`mx-auto mb-2.5 h-1.5 w-11 rounded-full`,style:{backgroundColor:Z.subtleBorder}}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between px-4`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>qn(!1),"aria-label":`Collapse now playing`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,children:(0,$.jsx)(Ee,{className:`h-6 w-6`})}),(0,$.jsx)(`span`,{className:`font-mono text-[11px] font-medium uppercase tracking-widest`,style:{color:Z.mutedText},children:ca?`Audiobook · ${j}×`:`Now Playing`}),(0,$.jsxs)(`div`,{className:`flex items-center gap-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>Fi(aa,!1),"aria-label":`Lyrics`,title:`Lyrics`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:(Vt=oa.lyrics)!=null&&Vt.trim()?X.accentLight:Z.mutedText},children:(0,$.jsx)(Be,{className:`h-4.5 w-4.5`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:()=>yr(!0),"aria-label":`Sleep timer`,title:`Sleep Timer`,className:`flex h-11 items-center gap-1 rounded-full px-2 transition-colors hover:bg-black/10`,style:{color:Xe===null?Z.mutedText:X.accentLight},children:[(0,$.jsx)(Yt,{className:`h-4.5 w-4.5`}),Xe!==null&&(0,$.jsx)(`span`,{className:`font-mono text-[11px] font-semibold tabular-nums`,children:Ni(Xe)})]}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Xn(!0),uo(!0)},"aria-label":`Expand artwork full-screen`,title:`Full-Screen Art`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(ft,{className:`h-4.5 w-4.5`})})]})]})]';
  const hudCardTopPatch =
    'className:`relative shrink-0 pt-4 pb-1`,children:[' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 380 28`,preserveAspectRatio:`none`,className:`nexus-hud-np-top-frame`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M0 10 H72 L86 2 H148`,stroke:`#ffe600`,strokeWidth:2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M232 2 H294 L308 10 H380`,stroke:`#ffe600`,strokeWidth:2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M152 2 L166 10 H214 L228 2`,stroke:`#22d3ee`,strokeWidth:2.6,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M0 15 H56 L72 24 H134`,stroke:`rgba(34,211,238,0.45)`,strokeWidth:1.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M246 24 H308 L324 15 H380`,stroke:`rgba(34,211,238,0.45)`,strokeWidth:1.2,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M296 9 H322 L329 4 H303 Z`,fill:`#ff2a85`,opacity:0.9}),' +
        '(0,$.jsx)(`path`,{d:`M58 9 H84 L77 4 H51 Z`,fill:`#ff2a85`,opacity:0.9})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`relative z-10 flex items-center justify-between px-4`,children:[' +
        '(0,$.jsx)(`button`,{type:`button`,onClick:()=>qn(!1),"aria-label":`Collapse now playing`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:`#22d3ee`},children:(0,$.jsx)(Ee,{className:`h-6 w-6`})}),' +
        '(0,$.jsxs)(`span`,{className:`nexus-hud-bracket-tag relative inline-flex items-center px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-widest`,style:{color:`#fde047`},children:[hudBracketSvg,(0,$.jsx)(`span`,{className:`relative z-10`,children:ca?`Audiobook · ${j}×`:`Now Playing`})]}),' +
        '(0,$.jsxs)(`div`,{className:`flex items-center gap-0.5`,children:[' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>Fi(aa,!1),"aria-label":`Lyrics`,title:`Lyrics`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:(Vt=oa.lyrics)!=null&&Vt.trim()?`#ffe600`:`#22d3ee`},children:(0,$.jsx)(Be,{className:`h-4.5 w-4.5`})}),' +
          '(0,$.jsxs)(`button`,{type:`button`,onClick:()=>yr(!0),"aria-label":`Sleep timer`,title:`Sleep Timer`,className:`flex h-11 items-center gap-1 rounded-full px-2 transition-colors hover:bg-white/10`,style:{color:Xe===null?`#22d3ee`:`#ffe600`},children:[(0,$.jsx)(Yt,{className:`h-4.5 w-4.5`}),Xe!==null&&(0,$.jsx)(`span`,{className:`font-mono text-[11px] font-semibold tabular-nums`,children:Ni(Xe)})]}),' +
          '(0,$.jsx)(`button`,{type:`button`,onClick:()=>{Xn(!0),uo(!0)},"aria-label":`Expand artwork full-screen`,title:`Full-Screen Art`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:`#22d3ee`},children:(0,$.jsx)(ft,{className:`h-4.5 w-4.5`})})' +
        ']})' +
      ']})' +
    ']';
  if (!html.includes(hudCardTopOrig)) throw new Error('Missing Card NowPlaying top header hook');
  html = html.replace(hudCardTopOrig, hudCardTopPatch);

  // Armored Multi-Color Square Octagonal Artwork SVG Helper (reused for Mobile Card + Desktop Studio)
  const hudNpArtBezelSvg =
    '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 320 320`,className:`nexus-hud-np-art-svg`,fill:`none`,children:[' +
      '(0,$.jsx)(`path`,{d:`M34 11 H286 L309 34 V286 L286 309 H34 L11 286 V34 Z`,stroke:`#22d3ee`,strokeWidth:1.6,opacity:0.92}),' +
      '(0,$.jsx)(`path`,{d:`M174 8 H274 L312 46 V132`,stroke:`#ffe600`,strokeWidth:6,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M8 242 V276 L44 312 H122`,stroke:`#ffe600`,strokeWidth:6,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M204 312 H276 L312 276 V186`,stroke:`#ffe600`,strokeWidth:6,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M8 134 V44 L44 8 H102`,stroke:`#38f6ff`,strokeWidth:3.2,strokeLinecap:`round`,strokeLinejoin:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M126 10 H168`,stroke:`#38f6ff`,strokeWidth:4.5,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M134 310 H190`,stroke:`#38f6ff`,strokeWidth:3.8,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M88 15 L95 7 M98 15 L105 7 M108 15 L115 7 M118 15 L125 7`,stroke:`#ff2a85`,strokeWidth:2.6,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M305 144 L313 137 M305 154 L313 147 M305 164 L313 157 M305 174 L313 167`,stroke:`#ff2a85`,strokeWidth:2.6,strokeLinecap:`round`}),' +
      '(0,$.jsx)(`path`,{d:`M6 212 L14 205 M6 222 L14 215 M6 232 L14 225`,stroke:`#ff2a85`,strokeWidth:2.4,strokeLinecap:`round`})' +
    ']})';

  const hudCardBodyOrig =
    '(0,$.jsx)(`div`,{className:`flex flex-1 items-center justify-center py-2`,children:(0,$.jsx)(`div`,{className:`aspect-square w-full max-w-[300px] sm:max-w-[330px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})})}),(0,$.jsxs)(`div`,{className:`mx-auto w-full max-w-md space-y-5`,children:[(0,$.jsxs)(`div`,{className:`flex items-start justify-between gap-3`,children:[(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-0.5 pt-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>pe(aa.id),"aria-label":oa.isFavorite?`Remove from favorites`:`Add to favorites`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,children:(0,$.jsx)($e,{className:`h-5 w-5 ${oa.isFavorite?`fill-rose-500 text-rose-500`:``}`,style:oa.isFavorite?void 0:{color:Z.mutedText}})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>Rn(aa),"aria-label":`More options for ${oa.title}`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(Ne,{className:`h-5 w-5`})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-right`,children:[(0,$.jsx)(`h2`,{className:`truncate font-display text-xl font-semibold leading-snug sm:text-2xl`,style:{color:Z.text},children:oa.title}),(0,$.jsx)(`p`,{className:`mt-0.5 truncate text-sm font-medium`,style:{color:Z.mutedText},children:oa.artist})]})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,className:`space-y-1.5`,children:[(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:B,accentColor:v?X.accentLight:Z.trackFill,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:Z.trackBg},thumbBorderColor:v?X.accentLight:Z.trackFill,ariaLabel:`Seek audio position`}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between font-mono text-xs font-medium tabular-nums`,style:{color:Z.mutedText},children:[(0,$.jsx)(`span`,{children:n9(f)}),(0,$.jsx)(`span`,{children:n9(sa)})]})]}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:le,"aria-label":`Shuffle ${m?`On`:`Off`}`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:m?X.accentLight:Z.mutedText},children:(0,$.jsx)(Rt,{className:`h-5 w-5`})}),(0,$.jsx)(`button`,{type:`button`,onClick:se,"aria-label":`Previous track`,className:`flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-black/10`,style:{color:Z.text},children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-current`})}),(0,$.jsx)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`flex h-16 w-16 items-center justify-center rounded-2xl shadow-xl transition-transform active:scale-95`,style:{backgroundColor:v?X.accent:Z.pillBg,border:`2px solid ${v?X.accentBorder:Z.subtleBorder}`,color:v?X.accentContrastText:Z.text},children:d?(0,$.jsx)(xt,{className:`h-8 w-8 fill-current`}):(0,$.jsx)(Tt,{className:`ml-1 h-8 w-8 fill-current`})}),(0,$.jsx)(`button`,{type:`button`,onClick:ce,"aria-label":`Next track`,className:`flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-black/10`,style:{color:Z.text},children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-current`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,className:`relative flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:h===`off`?Z.mutedText:X.accentLight},children:[(0,$.jsx)(Ot,{className:`h-5 w-5`}),h===`one`&&(0,$.jsx)(`span`,{className:`absolute right-2 top-2 font-mono text-[9px] font-bold`,style:{color:X.accentLight},children:`1`})]})]})';
  const hudCardBodyPatch =
    '(0,$.jsx)(`div`,{className:`flex flex-1 items-center justify-center py-3`,children:(0,$.jsxs)(`div`,{className:`nexus-hud-np-art-wrap`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-np-art`,children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`h-20 w-20`,style:{color:`rgba(34,211,238,0.45)`}}),ir&&(0,$.jsx)(`span`,{className:`mt-2 font-mono text-[11px]`,style:{color:`#22d3ee`},children:`Art hidden by settings`})]})}),' +
    hudNpArtBezelSvg +
    ']})}),(0,$.jsxs)(`div`,{className:`mx-auto w-full max-w-md space-y-5`,children:[(0,$.jsxs)(`div`,{className:`flex items-start justify-between gap-3`,children:[(0,$.jsxs)(`div`,{className:`flex shrink-0 items-center gap-0.5 pt-0.5`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>pe(aa.id),"aria-label":oa.isFavorite?`Remove from favorites`:`Add to favorites`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:oa.isFavorite?`#ff2a85`:`#22d3ee`},children:(0,$.jsx)($e,{className:`h-5 w-5 ${oa.isFavorite?`fill-rose-500`:``}`})}),(0,$.jsx)(`button`,{type:`button`,onClick:()=>Rn(aa),"aria-label":`More options for ${oa.title}`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:`#22d3ee`},children:(0,$.jsx)(Ne,{className:`h-5 w-5`})})]}),(0,$.jsxs)(`div`,{className:`min-w-0 flex-1 text-right`,children:[(0,$.jsx)(`h2`,{className:`truncate font-display text-xl font-bold leading-snug sm:text-2xl`,style:{color:`#fde047`},children:oa.title}),(0,$.jsx)(`p`,{className:`mt-0.5 truncate text-sm font-medium`,style:{color:`#22d3ee`},children:oa.artist})]})]}),(0,$.jsxs)(`div`,{"data-sheet-no-drag":`true`,className:`space-y-1.5`,children:[(0,$.jsx)(CT,{value:f,max:sa>0?sa:1,onChange:B,accentColor:`#ffe600`,trackClassName:`bg-transparent`,trackStyle:{backgroundColor:`rgba(34,211,238,0.22)`},thumbBorderColor:`#ffe600`,ariaLabel:`Seek audio position`}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between font-mono text-xs font-semibold tabular-nums`,style:{color:`#fde047`},children:[(0,$.jsx)(`span`,{children:n9(f)}),(0,$.jsx)(`span`,{children:n9(sa)})]})]}),(0,$.jsxs)(`div`,{className:`flex items-center justify-between pt-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:le,"aria-label":`Shuffle ${m?`On`:`Off`}`,className:`flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:m?`#ffe600`:`#22d3ee`},children:(0,$.jsx)(Rt,{className:`h-5 w-5`})}),(0,$.jsx)(`button`,{type:`button`,onClick:se,"aria-label":`Previous track`,className:`flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-white/10`,style:{color:`#ffe600`},children:(0,$.jsx)(zt,{className:`h-7 w-7 fill-current`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:oe,"aria-label":d?`Pause`:`Play`,className:`nexus-hud-np-play relative flex items-center justify-center transition-transform active:scale-95`,children:[(0,$.jsx)(`span`,{"aria-hidden":`true`,className:`nexus-hud-np-play-core`}),(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 84 84`,className:`nexus-hud-np-play-svg`,fill:`none`,children:[(0,$.jsx)(`path`,{d:`M25 11 H59 L73 25 V59 L59 73 H25 L11 59 V25 Z`,stroke:`#ffe600`,strokeWidth:2.6}),(0,$.jsx)(`path`,{d:`M27 14.5 H57 L69.5 27 V57 L57 69.5 H27 L14.5 57 V27 Z`,stroke:`#fde047`,strokeWidth:1.1,opacity:0.65}),(0,$.jsx)(`path`,{d:`M29 4 H55 M29 80 H55`,stroke:`#22d3ee`,strokeWidth:3.2,strokeLinecap:`round`}),(0,$.jsx)(`path`,{d:`M6 25 L20 11 M64 11 L78 25 M6 59 L20 73 M64 73 L78 59`,stroke:`#ff2a85`,strokeWidth:3.2,strokeLinecap:`round`})]}),(0,$.jsx)(`span`,{className:`relative z-10 flex items-center justify-center`,style:{color:`#fde047`},children:d?(0,$.jsx)(xt,{className:`h-8 w-8 fill-current`}):(0,$.jsx)(Tt,{className:`ml-1 h-8 w-8 fill-current`})})]}),(0,$.jsx)(`button`,{type:`button`,onClick:ce,"aria-label":`Next track`,className:`flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 hover:bg-white/10`,style:{color:`#ffe600`},children:(0,$.jsx)(Bt,{className:`h-7 w-7 fill-current`})}),(0,$.jsxs)(`button`,{type:`button`,onClick:V,"aria-label":`Repeat: ${h}`,className:`relative flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:h===`off`?`#22d3ee`:`#ffe600`},children:[(0,$.jsx)(Ot,{className:`h-5 w-5`}),h===`one`&&(0,$.jsx)(`span`,{className:`absolute right-2 top-2 font-mono text-[9px] font-bold`,style:{color:`#ffe600`},children:`1`})]})]})';
  if (!html.includes(hudCardBodyOrig)) throw new Error('Missing Card NowPlaying body hook');
  html = html.replace(hudCardBodyOrig, hudCardBodyPatch);

  // Card NowPlaying Bottom Console Footer
  const hudCardBotOrig =
    'className:`flex h-14 shrink-0 items-center justify-between px-4 sm:px-6`,style:{borderTop:`1px solid ${Z.subtleBorder}`},children:[(0,$.jsxs)(`div`,{className:`flex items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!0),"aria-label":`Player settings`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-black/10`,style:{color:Z.mutedText},children:(0,$.jsx)(It,{className:`h-4 w-4`})})]})';
  const hudCardBotPatch =
    'className:`relative flex h-14 shrink-0 items-center justify-between px-4 sm:px-6`,style:{borderTop:`1px solid rgba(34,211,238,0.2)`},children:[' +
      '(0,$.jsxs)(`svg`,{"aria-hidden":`true`,viewBox:`0 0 380 18`,preserveAspectRatio:`none`,className:`nexus-hud-np-bot-frame`,fill:`none`,children:[' +
        '(0,$.jsx)(`path`,{d:`M0 16 H96 L112 6 H268 L284 16 H380`,stroke:`rgba(34,211,238,0.52)`,strokeWidth:1.4,vectorEffect:`non-scaling-stroke`}),' +
        '(0,$.jsx)(`path`,{d:`M168 6 H212`,stroke:`#38f6ff`,strokeWidth:3.5,strokeLinecap:`round`,vectorEffect:`non-scaling-stroke`})' +
      ']}),' +
      '(0,$.jsxs)(`div`,{className:`relative z-10 flex items-center gap-1`,children:[(0,$.jsx)(`button`,{type:`button`,onClick:()=>sr(!0),"aria-label":`Player settings`,className:`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-white/10`,style:{color:`#22d3ee`},children:(0,$.jsx)(It,{className:`h-4 w-4`})})]})';
  if (!html.includes(hudCardBotOrig)) throw new Error('Missing Card NowPlaying bottom bar hook');
  html = html.replace(hudCardBotOrig, hudCardBotPatch);

  // Desktop Studio Cover Artwork Frame
  const hudStudioCoverOrig =
    'className:`aspect-square w-full max-w-[300px] xl:max-w-[340px] overflow-hidden rounded-2xl shadow-2xl`,style:{backgroundColor:Z.bgSecondary,border:`1px solid ${Z.subtleBorder}`},children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`h-20 w-20 opacity-40`}),ir&&(0,$.jsx)(`span`,{className:`mt-2 font-mono text-[11px]`,style:{color:Z.mutedText},children:`Art hidden by settings`})]})';
  const hudStudioCoverPatch =
    'className:`nexus-hud-np-art-wrap`,children:[(0,$.jsx)(`div`,{className:`nexus-hud-np-art`,children:!ir&&oa.coverUrl?(0,$.jsx)(`img`,{src:oa.coverUrl,alt:oa.title,referrerPolicy:`no-referrer`,className:`h-full w-full object-cover`}):(0,$.jsxs)(`div`,{className:`flex h-full w-full flex-col items-center justify-center`,children:[(0,$.jsx)(_t,{className:`h-20 w-20`,style:{color:`rgba(34,211,238,0.45)`}}),ir&&(0,$.jsx)(`span`,{className:`mt-2 font-mono text-[11px]`,style:{color:`#22d3ee`},children:`Art hidden by settings`})]})}),' +
    hudNpArtBezelSvg +
    ']';
  if (html.includes(hudStudioCoverOrig)) {
    html = html.replace(hudStudioCoverOrig, hudStudioCoverPatch);
  }

  // Inject Self-Contained Pure CSS Cyber HUD Stylesheet into <head> (zero reliance on uncompiled Tailwind arbitrary classes)
  const cyberCss =
    '<style id="__nexus-cyber-hud-style__">' +
    ':root{--nx-hud-gold:#ffe600;--nx-hud-gold-hi:#fde047;--nx-hud-cyan:#22d3ee;--nx-hud-pink:#ff2a85;--nx-hud-bg:#050a0f;}' +
    '.nexus-hud-shell,.nexus-hud-canvas{background-color:#050a0f;background-image:radial-gradient(120% 55% at 8% -5%,rgba(34,211,238,0.16),transparent 52%),radial-gradient(95% 45% at 96% 6%,rgba(255,230,0,0.08),transparent 48%),radial-gradient(90% 45% at 50% 100%,rgba(34,211,238,0.1),transparent 55%),linear-gradient(rgba(34,211,238,0.032) 1px,transparent 1px),linear-gradient(90deg,rgba(34,211,238,0.032) 1px,transparent 1px);background-size:100% 100%,100% 100%,100% 100%,28px 28px,28px 28px;}' +
    '.nexus-hud-header{background:linear-gradient(180deg,rgba(7,23,36,0.93) 0%,rgba(5,12,20,0.88) 100%);border-bottom:1px solid var(--nexus-line-mid,rgba(34,211,238,0.34));box-shadow:0 4px 20px rgba(0,0,0,0.48),inset 0 -1px 0 rgba(255,230,0,0.15);}' +
    '.nexus-hud-pcb-svg{position:absolute;inset:0;width:100%;height:100%;opacity:0.35;pointer-events:none;}' +
    '.nexus-hud-logo-wrap{padding:0;line-height:0;}' +
    '.nexus-hud-logo-wordmark{display:block;width:120px;height:35px;overflow:visible;filter:drop-shadow(0 0 8px rgba(255,42,133,0.34)) drop-shadow(0 0 10px rgba(34,211,238,0.28));}' +
    '@media(min-width:400px){.nexus-hud-logo-wordmark{width:136px;height:39px;}}' +
    '@media(min-width:640px){.nexus-hud-logo-wordmark{width:162px;height:46px;}}' +
    '.nexus-hud-logo-desk{display:inline-flex;align-items:center;line-height:0;}' +
    '.nexus-hud-logo-svg-desk{display:block;width:184px;height:52px;overflow:visible;filter:drop-shadow(0 0 10px rgba(255,42,133,0.38)) drop-shadow(0 0 12px rgba(34,211,238,0.3));}' +
    '.nexus-hud-reticle{width:36px;height:36px;border:1px solid rgba(34,211,238,0.35)!important;background:radial-gradient(circle at 50% 42%,rgba(14,46,64,0.82),rgba(5,14,22,0.95))!important;box-shadow:inset 0 0 10px rgba(34,211,238,0.16),0 0 12px rgba(34,211,238,0.18);transition:transform 140ms cubic-bezier(0.16,1,0.3,1),filter 140ms;}' +
    '@media(min-width:640px){.nexus-hud-reticle{width:40px;height:40px;}.nexus-hud-reticle-rescan{width:auto;padding:0 12px;}}' +
    '.nexus-hud-rescan-label{color:#cffafe;}' +
    '.nexus-hud-reticle-pill{height:32px;padding:0 8px;font-size:10.5px;gap:4px;border:1px solid rgba(34,211,238,0.38)!important;background:radial-gradient(circle at 50% 42%,rgba(14,46,64,0.82),rgba(5,14,22,0.95))!important;box-shadow:inset 0 0 10px rgba(34,211,238,0.16),0 0 10px rgba(34,211,238,0.16);}' +
    '.nexus-hud-reticle-svg{position:absolute;top:-3px;left:-3px;width:calc(100% + 6px);height:calc(100% + 6px);pointer-events:none;}' +
    '.nexus-hud-reticle:hover,.nexus-hud-reticle-pill:hover{filter:drop-shadow(0 0 8px rgba(34,211,238,0.5));}' +
    '.nexus-hud-reticle:active,.nexus-hud-reticle-pill:active{transform:scale(0.95);}' +
    '.nexus-hud-reticle-active{box-shadow:inset 0 0 12px rgba(255,230,0,0.28),0 0 16px rgba(255,230,0,0.35)!important;color:#ffe600!important;}' +
    '.nexus-hud-tab{position:relative;display:inline-flex;align-items:center;justify-content:center;height:40px;padding:3px;flex-shrink:0;white-space:nowrap;filter:drop-shadow(0 0 4px rgba(34,211,238,0.2));}' +
    '.nexus-hud-tab[data-active="true"]{filter:drop-shadow(0 0 10px rgba(255,230,0,0.4)) drop-shadow(0 0 5px rgba(255,42,133,0.45));}' +
    '.nexus-hud-tab-cap-l{position:absolute;left:0;top:0;width:22px;height:40px;pointer-events:none;}' +
    '.nexus-hud-tab-cap-r{position:absolute;right:0;top:0;width:22px;height:40px;pointer-events:none;}' +
    '.nexus-hud-tab-edge-t{position:absolute;left:21px;right:21px;top:1px;height:1.8px;pointer-events:none;}' +
    '.nexus-hud-tab-edge-b{position:absolute;left:21px;right:21px;bottom:1px;height:1.8px;pointer-events:none;}' +
    '.nexus-hud-tab-inner{position:relative;z-index:10;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;font-size:13px;font-weight:600;color:#f1f5f9;clip-path:polygon(8px 0,calc(100% - 4px) 0,100% 5px,100% calc(100% - 8px),calc(100% - 8px) 100%,4px 100%,0 calc(100% - 5px),0 8px);background:linear-gradient(135deg,rgba(12,30,45,0.95),rgba(7,18,28,0.97));box-shadow:inset 0 0 0 1px rgba(34,211,238,0.42);}' +
    '.nexus-hud-tab-inner[data-active="true"]{font-weight:800;color:#09090b;background:linear-gradient(135deg,#fff59d 0%,#ffe600 54%,#f59e0b 100%)!important;box-shadow:inset 0 0 0 1px rgba(255,255,255,0.45)!important;}' +
    '.nexus-hud-tab-count{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-variant-numeric:tabular-nums;color:#cbd5e1;}' +
    '.nexus-hud-tab-inner[data-active="true"] .nexus-hud-tab-count{color:#09090b;opacity:0.82;}' +
    '.nexus-hud-tab-chev{margin-left:2px;font-size:13px;font-weight:900;line-height:1;color:#09090b;opacity:0.88;}' +
    '.nexus-hud-art-box{position:relative;overflow:visible;filter:drop-shadow(0 0 7px rgba(56,246,255,0.42));}' +
    '.nexus-hud-art-box[data-active="true"]{filter:drop-shadow(0 0 11px rgba(255,230,0,0.58));}' +
    '.nexus-hud-art{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;overflow:hidden;background:#06111c;clip-path:polygon(18.75% 0%,81.25% 0%,100% 18.75%,100% 81.25%,81.25% 100%,18.75% 100%,0% 81.25%,0% 18.75%);}' +
    '.nexus-hud-art-svg{position:absolute;top:-5px;left:-5px;right:-5px;bottom:-5px;width:calc(100% + 10px);height:calc(100% + 10px);pointer-events:none;z-index:20;overflow:visible;}' +
    '.nexus-hud-eq-wrap{position:absolute;inset:0;display:flex;align-items:flex-end;justify-content:center;gap:4px;padding-bottom:12px;background:rgba(6,15,23,0.84);}' +
    '.nexus-hud-eq-bar{width:4.5px;border-radius:9999px;}' +
    '.nexus-hud-eq-1{height:14px;}.nexus-hud-eq-2{height:21px;}.nexus-hud-eq-3{height:12px;}' +
    '.nexus-hud-eq-1-idle{height:11px;opacity:0.9;}.nexus-hud-eq-2-idle{height:18px;opacity:0.95;}.nexus-hud-eq-3-idle{height:9px;opacity:0.9;}' +
    '.nexus-hud-row{border-bottom:1px solid var(--nexus-line-soft,rgba(34,211,238,0.12));border-radius:0!important;}' +
    '.nexus-hud-row:hover{background-color:rgba(6,182,212,0.06);}' +
    '.nexus-hud-row.lightweight-row{contain:layout style;min-height:68px;}' +
    '.nexus-hud-row[data-active="true"]{background:linear-gradient(90deg,rgba(255,230,0,0.22) 0%,rgba(234,179,8,0.11) 62%,rgba(34,211,238,0.15) 100%)!important;box-shadow:0 0 18px rgba(255,230,0,0.16);}' +
    '.nexus-hud-row-title{color:#f8fafc;letter-spacing:-0.01em;}' +
    '.nexus-hud-row[data-active="true"] .nexus-hud-row-title{color:#ffffff;}' +
    '.nexus-hud-row-scan{position:absolute;inset:0;z-index:0;pointer-events:none;}' +
    '.nexus-hud-row-top{position:absolute;left:0;right:0;top:0;height:1.5px;background:linear-gradient(90deg,rgba(255,230,0,0.88),#fde047,#22d3ee);}' +
    '.nexus-hud-row-bot{position:absolute;left:0;right:0;bottom:0;height:1.5px;background:linear-gradient(90deg,rgba(255,230,0,0.88),#facc15,#22d3ee);}' +
    '.nexus-hud-row-lcap{position:absolute;left:0;top:0;bottom:0;width:38px;height:100%;opacity:0.32;pointer-events:none;}' +
    '.nexus-hud-row-rcap{position:absolute;right:0;top:0;bottom:0;width:98px;height:100%;pointer-events:none;}' +
    '.nexus-hud-mini{filter:drop-shadow(0 10px 24px rgba(0,0,0,0.75)) drop-shadow(0 0 8px rgba(34,211,238,0.18));}' +
    '.nexus-hud-mini-bg{position:absolute;top:2px;right:2px;bottom:2px;left:24px;z-index:0;pointer-events:none;background:linear-gradient(135deg,rgba(8,22,36,0.96) 0%,rgba(4,10,18,0.98) 100%);clip-path:polygon(13px 0,calc(100% - 13px) 0,100% 13px,100% calc(100% - 13px),calc(100% - 13px) 100%,13px 100%,0 calc(100% - 13px),0 13px);}' +
    '.nexus-hud-mini-rcap{position:absolute;top:0;right:0;bottom:0;width:128px;height:100%;z-index:20;pointer-events:none;}' +
    '.nexus-hud-mini-rail-t{position:absolute;top:2px;left:50px;right:127px;height:2px;background:#ffe600;z-index:20;pointer-events:none;}' +
    '.nexus-hud-mini-rail-b{position:absolute;bottom:2px;left:50px;right:127px;height:2px;background:#ffe600;z-index:20;pointer-events:none;}' +
    '.nexus-hud-mini-album{color:#fde047;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;}' +
    '.nexus-hud-mini-title{font-size:13.5px;font-weight:700;line-height:1.25;}' +
    '.nexus-hud-mini-artist{font-size:11px;}' +
    '.nexus-hud-play{filter:drop-shadow(0 0 10px rgba(255,230,0,0.35));}' +
    '.nexus-hud-play-core{position:absolute;inset:2px;pointer-events:none;clip-path:polygon(9px 0,calc(100% - 9px) 0,100% 9px,100% calc(100% - 9px),calc(100% - 9px) 100%,9px 100%,0 calc(100% - 9px),0 9px);background:radial-gradient(circle at 50% 42%,rgba(255,230,0,0.28),rgba(234,179,8,0.14));}' +
    '.nexus-hud-play-svg{position:absolute;top:-2px;left:-2px;width:48px;height:48px;pointer-events:none;}' +
    '.nexus-hud-bottom-nav{background:transparent!important;border-top:none!important;filter:drop-shadow(0 -6px 20px rgba(0,0,0,0.65));}' +
    '.nexus-hud-nav-btn{color:rgba(207,250,254,0.75);}' +
    '.nexus-hud-nav-btn:hover{color:#cffafe;}' +
    '.nexus-hud-nav-btn[data-active="true"]{color:#fde047;background:radial-gradient(85% 95% at 50% 8%,rgba(255,230,0,0.24),transparent 76%);}' +
    '.nexus-hud-nav-mid{padding-top:6px;}' +
    '.nexus-hud-sidebar{background:linear-gradient(180deg,rgba(6,16,26,0.97) 0%,rgba(4,9,15,0.99) 100%);border-right:1.5px solid rgba(34,211,238,0.34);}' +
    '.nexus-hud-desk-mini{box-shadow:0 -4px 24px rgba(0,0,0,0.65),0 -1px 14px rgba(34,211,238,0.22);}' +
    '.nexus-hud-np-sheet{background-color:#050a0f!important;background-image:radial-gradient(110% 48% at 50% 18%,rgba(34,211,238,0.12),transparent 62%),radial-gradient(85% 40% at 50% 82%,rgba(255,230,0,0.08),transparent 60%),linear-gradient(rgba(34,211,238,0.03) 1px,transparent 1px),linear-gradient(90deg,rgba(34,211,238,0.03) 1px,transparent 1px);background-size:100% 100%,100% 100%,28px 28px,28px 28px;}' +
    '.nexus-hud-np-top-frame{position:absolute;top:0;left:0;right:0;width:100%;height:26px;pointer-events:none;z-index:0;}' +
    '.nexus-hud-np-bot-frame{position:absolute;bottom:0;left:0;right:0;width:100%;height:18px;pointer-events:none;z-index:0;}' +
    '.nexus-hud-bracket-tag{position:relative;}' +
    '.nexus-hud-bracket-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}' +
    '.nexus-hud-np-art-wrap{position:relative;width:100%;max-width:296px;aspect-ratio:1/1;overflow:visible;filter:drop-shadow(0 12px 32px rgba(0,0,0,0.72)) drop-shadow(0 0 12px rgba(34,211,238,0.22));}' +
    '@media(min-width:640px){.nexus-hud-np-art-wrap{max-width:320px;}}' +
    '.nexus-hud-np-art{position:relative;width:100%;height:100%;overflow:hidden;background:#06111c;clip-path:polygon(8% 0%,92% 0%,100% 8%,100% 92%,92% 100%,8% 100%,0% 92%,0% 8%);}' +
    '.nexus-hud-np-art-svg{position:absolute;top:-10px;left:-10px;right:-10px;bottom:-10px;width:calc(100% + 20px);height:calc(100% + 20px);pointer-events:none;z-index:20;overflow:visible;}' +
    '.nexus-hud-np-play{width:76px;height:76px;filter:drop-shadow(0 0 14px rgba(255,230,0,0.34)) drop-shadow(0 0 8px rgba(255,42,133,0.35));}' +
    '.nexus-hud-np-play-core{position:absolute;inset:12px;pointer-events:none;clip-path:polygon(14px 0,calc(100% - 14px) 0,100% 14px,100% calc(100% - 14px),calc(100% - 14px) 100%,14px 100%,0 calc(100% - 14px),0 14px);background:radial-gradient(circle at 50% 44%,rgba(255,230,0,0.3),rgba(234,179,8,0.12));}' +
    '.nexus-hud-np-play-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}' +
    '.nexus-hud-seek-focus:focus-visible{box-shadow:0 0 0 2px #22d3ee!important;}' +
    '.nexus-hud-seek-rail{position:relative;width:100%;height:12px;background:rgba(4,12,20,0.78);border:1px solid rgba(34,211,238,0.52);clip-path:polygon(5px 0,calc(100% - 5px) 0,100% 50%,calc(100% - 5px) 100%,5px 100%,0 50%);box-shadow:0 0 10px rgba(34,211,238,0.22);overflow:hidden;}' +
    '.nexus-hud-seek-cyan{position:absolute;inset:2px;background:linear-gradient(90deg,rgba(34,211,238,0.68) 0%,rgba(56,246,255,0.55) 65%,rgba(34,211,238,0.18) 100%);}' +
    '.nexus-hud-seek-gold{position:relative;height:100%;background:linear-gradient(90deg,#f59e0b 0%,#ffe600 70%,#fff9a6 100%);box-shadow:0 0 12px rgba(255,230,0,0.75);}' +
    '.nexus-hud-seek-thumb{pointer-events:none;position:absolute;top:50%;width:26px;height:26px;z-index:10;will-change:transform;filter:drop-shadow(0 0 8px rgba(255,230,0,0.65)) drop-shadow(0 0 5px rgba(34,211,238,0.6));}' +
    '.nexus-hud-seek-thumb-svg{display:block;width:100%;height:100%;}' +
    '.nexus-hud-fs-frame{position:absolute;inset:0;z-index:20;pointer-events:none;}' +
    '.nexus-hud-fs-svg{position:absolute;inset:0;width:100%;height:100%;filter:drop-shadow(0 0 8px rgba(255,230,0,0.35));}' +
    '.nexus-hud-fs-cross{position:absolute;width:44px;height:44px;opacity:0.42;pointer-events:none;}' +
    '.nexus-hud-fs-cross-tr{top:64px;right:24px;}' +
    '.nexus-hud-fs-cross-ml{top:28%;left:22px;}' +
    '.nexus-hud-fs-play{filter:drop-shadow(0 0 16px rgba(255,230,0,0.45));}' +
    '.nexus-hud-fs-play-core{position:absolute;inset:3px;pointer-events:none;clip-path:polygon(15px 0,calc(100% - 15px) 0,100% 15px,100% calc(100% - 15px),calc(100% - 15px) 100%,15px 100%,0 calc(100% - 15px),0 15px);background:radial-gradient(circle at 50% 42%,rgba(255,230,0,0.28),rgba(10,16,24,0.78));}' +
    '.nexus-hud-fs-play-svg{position:absolute;inset:-2px;width:calc(100% + 4px);height:calc(100% + 4px);pointer-events:none;}' +
    '</style>';
  html = html.replace('</head>', `${cyberCss}</head>`);

  fs.writeFileSync(outputHtmlPath, html, 'utf8');
  console.log(
    `Built ${outputHtmlPath} (${(html.length / 1024 / 1024).toFixed(2)} MB)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
