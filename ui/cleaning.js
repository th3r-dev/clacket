// Counts down Cleaning mode; Clacket closes this window when the lock ends.
// "Hold to finish" needs a full second's press, so a cloth brushing the trackpad can't end it.
const { invoke } = window.__TAURI__.core;
window.__TAURI__.event.listen("cleaning-tick", (e) => {
  document.getElementById("left").textContent = e.payload;
});
const btn = document.getElementById("finish");
let timer = null;
const cancel = () => { clearTimeout(timer); timer = null; btn.classList.remove("holding"); };
btn.addEventListener("pointerdown", (e) => {
  btn.setPointerCapture(e.pointerId);
  btn.classList.add("holding");
  timer = setTimeout(() => invoke("stop_cleaning"), 1000);
});
btn.addEventListener("pointerup", cancel);
btn.addEventListener("pointercancel", cancel);
btn.addEventListener("lostpointercapture", cancel);
