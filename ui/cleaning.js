// Counts down Cleaning mode (m:ss), or counts Space presses (n / 10) in Space mode; Clacket
// closes this window when the lock ends. Clacket sets window.CLEANING_MODE before this runs:
// { secs } for a timed lock, { spaces } for Space mode.
// "Hold to finish" needs a full second's press, so a cloth brushing the trackpad can't end it.
const { invoke } = window.__TAURI__.core;
const mode = window.CLEANING_MODE || { secs: 60 };
const left = document.getElementById("left");
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
if (mode.spaces) {
  left.textContent = `0 / ${mode.spaces}`;
  document.getElementById("what").textContent = `Press Space ${mode.spaces} times in a row to finish.`;
  document.getElementById("hint").textContent = "Or hold both Shifts for 2 s. Ends on its own after 10 min.";
} else {
  left.textContent = mmss(mode.secs);
}
window.__TAURI__.event.listen("cleaning-tick", (e) => {
  left.textContent = mode.spaces ? `${e.payload.spaces} / ${mode.spaces}` : e.payload.status;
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
