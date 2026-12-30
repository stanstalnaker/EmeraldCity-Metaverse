import { HMSNotificationTypes, HMSReactiveStore, selectIsConnectedToRoom, selectPeers, selectTracksMap } from "@100mslive/hms-video-store";
import type { Watch } from "./screen-feeds";

/** Watch a 100ms room: a presenter's shared screen if there is one, otherwise their camera. */
export const watch: Watch = (pass, w) => {
  const hms = new HMSReactiveStore();
  hms.triggerOnSubscribe();
  const store = hms.getStore(), actions = hms.getActions();
  const video = document.createElement("video");
  video.playsInline = true;
  video.muted = true;
  let track: string | null = null, joined = false, over = false;

  const end = () => {
    if (over) return;
    over = true;
    w.onEnd();
  };
  // 100ms plays the sound itself. It follows the picture: silent in the world, heard in the open panel.
  const sound = () => {
    void actions.setVolume(video.muted ? 0 : 100);
    if (!video.muted) void actions.unblockAudio();
  };
  video.addEventListener("volumechange", sound);

  const look = () => {
    if (!joined || over) return;
    const tracks = store.getState(selectTracksMap), hosts = store.getState(selectPeers).filter((p) => p.roleName === "host");
    const shown = (id?: string) => !!id && tracks[id]?.type === "video" && tracks[id]!.enabled;
    const next = hosts.flatMap((p) => p.auxiliaryTracks).find(shown) ?? hosts.map((p) => p.videoTrack).find(shown) ?? null;
    if (next === track) return;
    const before = track;
    track = next;
    if (before) void actions.detachVideo(before, video);
    if (next) void actions.attachVideo(next, video).then(() => track === next && w.onVideo(video));
    else w.onVideo(null);
    sound();
  };
  store.subscribe(look, selectPeers);
  store.subscribe(look, selectTracksMap);
  store.subscribe((on) => {
    if (on) {
      joined = true;
      look();
    } else if (joined) end();
  }, selectIsConnectedToRoom);
  hms.getNotifications().onNotification((n) => {
    if (n.type === HMSNotificationTypes.ROOM_ENDED || n.type === HMSNotificationTypes.REMOVED_FROM_ROOM) end();
    if (n.type === HMSNotificationTypes.ERROR && n.data?.isTerminal) end();
  });
  // The picture lives on a 3D screen, not in the page, so the kit mustn't hide it for being out of sight.
  actions.join({ userName: "Visitor", authToken: pass, autoManageVideo: false, autoManageWakeLock: false, settings: { isAudioMuted: true, isVideoMuted: true } }).catch(end);
  return { leave: () => void actions.leave().catch(() => {}) };
};
