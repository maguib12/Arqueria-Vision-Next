/**
 * Feature-based device profile for responsive presentation and capability hints.
 * Layout itself remains CSS-first; this module never relies on user-agent sniffing.
 */
export function classifyViewport(width,height,coarsePointer=false){
 const w=Number.isFinite(width)&&width>0?width:1024,h=Number.isFinite(height)&&height>0?height:768;
 const short=Math.min(w,h),long=Math.max(w,h);
 const formFactor=short<600?"phone":w<1100||coarsePointer&&w<1360?"tablet":"desktop";
 return{formFactor,orientation:w>=h?"landscape":"portrait",compact:formFactor==="phone",shortSide:short,longSide:long};
}
export function buildDeviceProfile(options={}){
 const viewport=classifyViewport(options.width,options.height,!!options.coarsePointer);
 return{
  ...viewport,
  inputMode:options.coarsePointer?"touch":"pointer",
  standalone:!!options.standalone,
  cameraAvailable:!!options.cameraAvailable,
  secureContext:!!options.secureContext,
  installPromptAvailable:!!options.installPromptAvailable,
  memoryGb:Number.isFinite(options.deviceMemory)?options.deviceMemory:null,
  logicalCores:Number.isFinite(options.hardwareConcurrency)?options.hardwareConcurrency:null
 };
}
export function readDeviceProfile(environment=globalThis){
 const win=environment.window||environment;
 const nav=environment.navigator||{};
 const screen=win.screen||{};
 const coarse=!!win.matchMedia?.("(pointer: coarse)")?.matches;
 const standalone=!!nav.standalone||!!win.matchMedia?.("(display-mode: standalone)")?.matches;
 return buildDeviceProfile({
  width:win.visualViewport?.width||win.innerWidth||screen.width,
  height:win.visualViewport?.height||win.innerHeight||screen.height,
  coarsePointer:coarse,standalone,
  cameraAvailable:!!nav.mediaDevices?.getUserMedia,
  secureContext:!!environment.isSecureContext,
  installPromptAvailable:!!environment.deferredInstallPrompt,
  deviceMemory:nav.deviceMemory,hardwareConcurrency:nav.hardwareConcurrency
 });
}
