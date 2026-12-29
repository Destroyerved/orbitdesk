// Shows the remote screen: stills or video, whichever is really arriving.

/**
 * The picture comes in two ways: stills from the first moment, and video once there is a
 * direct link. The video is shown only while new frames of it really appear. The host hears
 * which of the two is in use and sends stills whenever the video isn't.
 *
 * While it waits, the video plays behind the stills (class "waiting").
 *
 * onSize hears how large the picture is that people see, in pixels, whenever a new one appears.
 */
export function showPicture({ mux, video, canvas, channels: CH, onVideo = () => {}, onSize = () => {} }) {
  const ctx = canvas.getContext('2d');
  let showingVideo = false;
  let frames = 0;       // video frames that have appeared
  let framesBefore = 0; // the same, at the last look
  let lastFrame = 0;    // when the newest one appeared

  const useVideo = (on) => {
    if (on === showingVideo || mux.closed) return;
    showingVideo = on;
    if (on) {
      video.classList.remove('waiting');
      canvas.style.display = 'none';
      onSize(video.videoWidth, video.videoHeight);
    } // otherwise the next still takes over, so the screen never goes blank
    mux.sendJson(CH.CTRL, { t: 'screen:video', on });
    onVideo(on);
  };

  const resized = () => { if (showingVideo && !mux.closed) onSize(video.videoWidth, video.videoHeight); };
  video.addEventListener?.('resize', resized);

  const countFrame = () => { frames++; if (!mux.closed) video.requestVideoFrameCallback(countFrame); };
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(countFrame);

  const look = setInterval(() => {
    if (mux.closed) { clearInterval(look); video.removeEventListener?.('resize', resized); return; }
    if (document.hidden || !video.srcObject) return; // hidden pages get no frames
    if (video.paused) video.play().catch(() => {});  // phones pause it when the screen locks
    if (!video.requestVideoFrameCallback) frames = video.getVideoPlaybackQuality?.().totalVideoFrames || 0;
    const now = Date.now();
    if (frames !== framesBefore) lastFrame = now;
    if (!showingVideo && frames - framesBefore >= 2 && video.videoWidth) useVideo(true);
    else if (showingVideo && now - lastFrame > 3000) useVideo(false);
    framesBefore = frames;
  }, 500);
  document.addEventListener('visibilitychange', function back() {
    if (mux.closed) document.removeEventListener('visibilitychange', back);
    else lastFrame = Date.now();
  });

  mux.on('bin:' + CH.SCREEN, (_frameId, data) => {
    if (showingVideo) return;
    const url = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }));
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (showingVideo || mux.closed) return;
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.drawImage(img, 0, 0);
      canvas.style.display = 'block';
      video.classList.add('waiting');
      onSize(img.width, img.height);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  });

  return {
    videoArrives(stream) {
      if (mux.closed) return;
      video.srcObject = stream;
      video.play().catch(() => {});
    },
    videoLost() { useVideo(false); },
  };
}
