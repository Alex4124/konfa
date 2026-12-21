"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { RoomAudioRenderer, useAudioPlayback, useConnectionState, useParticipants, useRoomContext, useTracks } from "@livekit/components-react";
import { ConnectionState, LocalVideoTrack, RoomEvent, Track, type LocalTrackPublication, type RemoteParticipant } from "livekit-client";
import { AudioLines, Check, ChevronUp, Copy, Ellipsis, ExternalLink, EyeOff, Hand, MessageSquare, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, PictureInPicture2, Presentation, Radio, Smile, SwitchCamera, Users, Video, VideoOff, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Toaster } from "@/components/ui/sonner";
import { ThemeToggle } from "@/components/theme-toggle";
import { clusterButton, PresentationArea, type PresentationLayerProps } from "@/components/presentation-area";
import { MirrorPlaceholder, PresenterPip, type PipNotice } from "@/components/presenter-pip";
import { ParticipantTile, type TileLayout } from "@/components/participant-tile";
import { TileGrid } from "@/components/participant-tiles";
import { AuthorMarks, DepartedAuthors } from "@/components/annotations/author-marks";
import { BackgroundPicker, type VideoBackground } from "@/components/background-picker";
import { WorkspaceArea } from "@/components/workspace/workspace-area";
import type { WorkspaceHostActions, WorkspaceLayerProps } from "@/components/workspace/pane-chrome";
import { createStableBackgroundProcessor, type StableBackgroundProcessor } from "@/lib/stable-background";
import { flipLabel, oppositeFacing, supportsScreenShare, type Facing } from "@/lib/camera-facing";
import { useCameraCount } from "@/hooks/use-camera-count";
import { useCallQuality } from "@/hooks/use-call-quality";
import { useLinkLost } from "@/hooks/use-link-lost";
import { useWeakLinkHint } from "@/hooks/use-weak-link-hint";
import { accessLevel, accessRoomFromState, canAnnotate, canModerate, isShareOwner, type AccessMember } from "@/lib/annotation-permissions";
import { createStateRefresher, shareSnapshot, useAnnotationSync, windowTimers } from "@/hooks/use-annotation-sync";
import { useSurfaceHub } from "@/hooks/use-surface-hub";
import { useWorkspace } from "@/hooks/use-workspace";
import { useWorkspaceView } from "@/hooks/use-workspace-view";
import { useMaterialUpload } from "@/hooks/use-material-upload";
import { boardRange, canAnnotateBoard, nextStage, type StageChoice } from "@/lib/workspace";
import { orderMembers } from "@/lib/tile-grid";
import { resetArmedTool } from "@/hooks/use-annotation-prefs";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useShortLayout } from "@/hooks/use-short-layout";
import { useVisualViewportReset } from "@/hooks/use-visual-viewport-reset";
import { useLessonTouchGuard } from "@/hooks/use-lesson-touch-guard";
import { useDocumentPip, useDocumentPipSupported } from "@/hooks/use-document-pip";
import { usePresenterAlerts } from "@/hooks/use-presenter-alerts";
import { useAudioDevices, useRoomAudioDevice } from "@/hooks/use-audio-devices";
import { useMicSilence } from "@/hooks/use-mic-silence";
import { AudioDeviceMenu } from "@/components/audio-device-menu";
import { useNoiseFilter } from "@/hooks/use-noise-filter";
import { useNoiseFilterPref, useNoiseFilterSupported } from "@/hooks/use-noise-filter-pref";
import { pipFallbackSize, readAspectRatio, readDisplaySurface, type DisplaySurface } from "@/lib/presenter-pip";
import type { Role, RoomKind, RoomState } from "@/lib/confa-types";

type Joined = {
  member: { id: string; name: string; role: Role; canAnnotate: boolean };
  sessionToken: string; livekitToken: string; livekitUrl: string; guestUrl: string; seriesUrl?: string | null; kind: RoomKind;
};
type Props = { id: string; joined: Joined; initialCamera: boolean; initialFacing: Facing; background: VideoBackground | null; onBackgroundChange: (background: VideoBackground | null) => void; onLeave: () => void; onEnded: () => void; connectionError: string; away: boolean; onMedia: (media: { microphone: boolean; camera: boolean }) => void };

type FocusController = { setFocusBehavior: (behavior: "no-focus-change") => void };
type OwnShare = { shareId: string; surface: DisplaySurface };
type ApiError = Error & { status?: number; code?: string };
// Phones (portrait or landscape) start with the chat closed: it would cover the screen on join.
const PHONE_QUERY = "(max-width: 767px), (max-height: 520px)";
const railSize = "max-sm:size-9 short:size-9 tiny:size-8"; // 320 px phones: seven buttons fit the row or the rail
const moreItemClass = "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-40";
const NO_MEMBERS: RoomState["members"] = [];
const chatEmoji = ["😀", "😄", "😂", "😊", "😍", "👍", "👏", "🎉", "❤️", "🙏", "🤔", "😮", "😢", "🔥", "👋", "✅", "🙌", "😎", "🤝", "💯"];

export function RoomView({ id, joined, initialCamera, initialFacing, background, onBackgroundChange, onLeave, onEnded, connectionError, away, onMedia }: Props) {
  const room = useRoomContext();
  const connection = useConnectionState(room);
  const offline = useLinkLost(connection, away);
  const { canPlayAudio, startAudio } = useAudioPlayback(room);
  const participants = useParticipants();
  const cameras = useTracks([Track.Source.Camera]);
  const screens = useTracks([Track.Source.ScreenShare]);
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState(""); // the 3-second room poll's: the next good poll clears it
  const [dismissed, setDismissed] = useState(""); // the page's connection message the member closed (until another comes)
  const [panel, setPanel] = useState<"chat" | "people" | null>(() => typeof window !== "undefined" && window.matchMedia?.(PHONE_QUERY).matches ? null : "chat");
  const [moreOpen, setMoreOpen] = useState(false);
  const [expandedStage, setExpandedStage] = useState<string | null>(null); // "share:<id>" or "ws:<id>": that stage fills the room (local)
  // Both a screen share and the workspace: the viewer's own pick, else whichever started last (lib/workspace nextStage).
  const [stageMemo, setStageMemo] = useState<{ workspaceKey: string | null; shareKey: string | null; latest: StageChoice | null; choice: StageChoice | null }>({ workspaceKey: null, shareKey: null, latest: null, choice: null });
  const [message, setMessage] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [mic, setMic] = useState(room.localParticipant.isMicrophoneEnabled);
  const [cam, setCam] = useState(room.localParticipant.isCameraEnabled);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [facing, setFacing] = useState(initialFacing); // front or back camera, on a touch device
  const [ownShare, setOwnShare] = useState<OwnShare | null>(null); // what this member last started sharing (whole screen or not)
  const [selfPreviewShareId, setSelfPreviewShareId] = useState<string | null>(null); // a whole-screen share the presenter chose to see anyway
  const [pipNotice, setPipNotice] = useState<PipNotice | null>(null);
  const chatList = useRef<HTMLDivElement | null>(null);
  const messageInput = useRef<HTMLInputElement>(null);
  const stoppingShare = useRef(false);
  const endedRef = useRef(false);
  const cameraStarting = useRef(false);
  const cameraProcessor = useRef<StableBackgroundProcessor | null>(null);
  const appliedBackgroundUrl = useRef<string | null>(null);
  const backgroundQueue = useRef<Promise<void>>(Promise.resolve());
  const backgroundRef = useRef(background);
  const facingRef = useRef(initialFacing);
  const coarseRef = useRef(false);
  const previousBackground = useRef(background);
  const lastPermission = useRef<"on" | "off" | null>(null);
  useEffect(() => { backgroundRef.current = background; }, [background]);
  useVisualViewportReset();
  const [noiseWanted, setNoiseWanted] = useNoiseFilterPref();
  const noise = useNoiseFilter(room, noiseWanted, useNoiseFilterSupported());
  const { microphone: microphoneChoice, speakers: speakersChoice } = useAudioDevices(room);
  useRoomAudioDevice(room, "audioinput", microphoneChoice);
  useRoomAudioDevice(room, "audiooutput", speakersChoice);
  const activeIds = useMemo(() => new Set(participants.map((person) => person.identity)), [participants]);
  const self = state?.members.find((item) => item.id === joined.member.id);
  const role = self?.role || joined.member.role;
  const access = state ? accessRoomFromState(state.room) : null;
  const me: AccessMember = self ?? { id: joined.member.id, role, can_annotate: joined.member.canAnnotate };
  const canDraw = canAnnotate(me, access);
  const canModerateShare = canModerate(me, access);
  const permissionKey = access && role !== "host" ? (canAnnotate(me, { ...access, activeShareOwner: null }) ? "on" : "off") : null;
  const shareOwner = isShareOwner(me, access);
  const activeShareId = state?.room.activeShareId ?? null;
  const coarse = useMediaQuery("(pointer: coarse)");
  useEffect(() => { coarseRef.current = coarse; }, [coarse]);
  useLessonTouchGuard(coarse);
  const isShort = useShortLayout();
  const canPublish = role !== "viewer";
  // A phone or a tablet with a front and a back camera gets the switch where the share button was: phone browsers
  // cannot share a screen. A computer keeps its bar as it was.
  const [canShareScreen] = useState(() => supportsScreenShare());
  const cameraCount = useCameraCount(coarse && cam);
  const canFlip = coarse && cam && cameraCount >= 2;
  const activeScreen = state?.room.activeShareId
    ? screens.find((track) => track.participant.identity === state.room.activeShareOwner)
    : undefined;
  const isSharing = screens.some((track) => track.participant.identity === joined.member.id);
  const myShareRequest = state?.shareRequests.find((item) => item.member_id === joined.member.id);
  const pendingShareRequests = state?.shareRequests.filter((item) => item.status === "pending") || [];
  const approvedShareRequest = state?.shareRequests.find((item) => item.status === "approved");
  const visibleMembers = state?.members.filter((person) => activeIds.has(person.id)) || [];
  // The tiles: the teacher first, this member last. The participants list keeps the order of joining.
  const tileMembers = orderMembers(visibleMembers, joined.member.id);
  const pipSupported = useDocumentPipSupported();
  const { pipWindow, open: openPipWindow, close: closePip } = useDocumentPip("Пометки — Конфа");
  const showPipNotice = (text: string) => setPipNotice((current) => ({ id: (current?.id ?? 0) + 1, text }));
  const ownSurface = ownShare && ownShare.shareId === activeShareId ? ownShare.surface : null;
  // A whole-screen presenter does not see their own share here: drawn on the shared screen it would loop back into the stream.
  const mirrorGuard = shareOwner && ownSurface === "monitor" && selfPreviewShareId !== activeShareId;

  const api = useCallback(async (path: string, body?: Record<string, unknown>, signal?: AbortSignal) => {
    const response = await fetch(`/api/rooms/${id}/${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${joined.sessionToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    const result = await response.json() as Record<string, unknown>;
    if (!response.ok) throw Object.assign(new Error(typeof result.error === "string" ? result.error : "Не удалось выполнить действие"), { status: response.status, code: typeof result.code === "string" ? result.code : undefined }) as ApiError;
    return result;
  }, [id, joined.sessionToken]);

  const sync = useAnnotationSync({
    room, roomId: id, token: joined.sessionToken, self: { id: joined.member.id, name: joined.member.name }, state,
    requestRefresh: () => void refresh(),
    onNotice: (notice) => {
      toast(notice.text, { id: notice.code === "forbidden" ? "annotation-permission" : notice.code });
      if (pipWindow) showPipNotice(notice.text);
      if (notice.code === "forbidden") void refresh();
    },
  });
  // The workspace's marks: one store per band of the board and per page of the material, read through /surfaces.
  const hub = useSurfaceHub({
    room, roomId: id, token: joined.sessionToken, self: { id: joined.member.id, name: joined.member.name }, state,
    onNotice: (notice) => {
      toast(notice.text, { id: notice.code === "forbidden" ? "board-permission" : notice.code });
      if (notice.code === "forbidden") void refresh();
    },
  });
  // Marks live in the sync stores; RoomView re-renders only when the rest of the state changes.
  const [refresher] = useState(() => {
    let stateKey = "";
    return createStateRefresher({
      fetchState: async (signal) => await api("state?v=2", undefined, signal) as unknown as RoomState,
      sinks: [{ sink: sync, select: shareSnapshot }],
      onState: (next) => {
        setPollError("");
        const rest = { ...next, annotations: [] };
        const key = JSON.stringify(rest);
        if (key === stateKey) return;
        stateKey = key;
        setState(rest);
      },
      onError: (cause) => setPollError(cause instanceof Error ? cause.message : "Не удалось обновить комнату"),
      timers: windowTimers,
      now: () => performance.now(),
    });
  });
  const refresh = useCallback(() => refresher.run(), [refresher]);

  const workspace = useWorkspace({ server: state?.workspace, post: (body) => api("workspace", body), refresh, onError: setError });
  const view = workspace.view;
  const follow = useWorkspaceView({ room, members: state?.members ?? NO_MEMBERS, isHost: role === "host", save: (body) => api("workspace", body) });
  const materials = useMaterialUpload({ roomId: id, token: joined.sessionToken, onUploaded: (docId) => workspace.act({ action: "docSelect", docId }), onError: setError });
  const workspaceOpen = Boolean(view?.open);
  const canDrawBoard = workspaceOpen && canAnnotateBoard(self ?? { role, board_draw: 0 }, view);
  const shareActive = Boolean(activeScreen && state);
  const workspaceKey = workspaceOpen && view ? view.id : null;
  const shareKey = shareActive ? activeShareId : null;
  if (stageMemo.workspaceKey !== workspaceKey || stageMemo.shareKey !== shareKey) {
    const latest = shareKey && shareKey !== stageMemo.shareKey ? "share" : workspaceKey && workspaceKey !== stageMemo.workspaceKey ? "workspace" : stageMemo.latest;
    setStageMemo({ workspaceKey, shareKey, latest, choice: null });
  }
  const stage = nextStage({ workspaceOpen, shareActive, latest: stageMemo.latest, choice: stageMemo.choice });
  const chooseStage = (choice: StageChoice) => setStageMemo((memo) => ({ ...memo, choice }));
  const stageKey = stage === "share" && activeShareId ? `share:${activeShareId}` : stage === "workspace" && view ? `ws:${view.id}` : null;
  const expanded = Boolean(stageKey && expandedStage === stageKey);
  const boardPermission = workspaceOpen && role !== "host" ? (canDrawBoard ? "on" : "off") : null;
  const lastBoardPermission = useRef<"on" | "off" | null>(null);
  const workspaceId = view?.id ?? null;

  useEffect(() => {
    if (!state || state.room.status === "open" || endedRef.current) return;
    endedRef.current = true;
    room.disconnect();
    onEnded();
  }, [state, room, onEnded]);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [refresh]);

  useEffect(() => {
    if (!permissionKey) return;
    const previous = lastPermission.current;
    lastPermission.current = permissionKey;
    // A presenter keeps drawing on their own share whatever the switch says, so the toast would mislead them.
    if (!previous || previous === permissionKey || shareOwner) return;
    // Revoked or granted again: start over in the share's default tool (Просмотр for participants). External store write, no setState.
    if (activeShareId) resetArmedTool(activeShareId);
    toast.info(permissionKey === "on" ? "Ведущий разрешил вам рисовать на демонстрации" : "Ведущий отключил вам пометки", { id: "annotation-permission" });
  }, [permissionKey, shareOwner, activeShareId]);

  useEffect(() => {
    const previous = lastBoardPermission.current;
    lastBoardPermission.current = boardPermission;
    if (!previous || !boardPermission || previous === boardPermission) return;
    // Called to the board or sent back: start over in the default tool (Просмотр for students). External store write, no setState.
    if (workspaceId) resetArmedTool(`ws:${workspaceId}`);
    toast.info(boardPermission === "on" ? "Учитель разрешил вам рисовать на доске" : "Учитель отключил вам рисование на доске", { id: "board-permission" });
  }, [boardPermission, workspaceId]);

  // Stopping the share (server state and track both agree) closes the PiP window; its pagehide then clears the hook state.
  useEffect(() => {
    if (pipWindow && !shareOwner && !isSharing) pipWindow.close();
  }, [pipWindow, shareOwner, isSharing]);

  usePresenterAlerts({ store: sync.store, selfId: joined.member.id, enabled: shareOwner, suppressed: Boolean(pipWindow) });

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setExpandedStage(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  useEffect(() => {
    // Only the server (no participant) may ask for a refresh; annotation ops are handled by useAnnotationSync.
    const onData = (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (topic !== "confa" || participant) return;
      try {
        if (JSON.parse(new TextDecoder().decode(payload))?.type === "state-changed") void refresh();
      } catch { /* Ignore malformed data */ }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => { room.off(RoomEvent.DataReceived, onData); };
  }, [room, refresh]);

  useEffect(() => { chatList.current?.scrollTo({ top: chatList.current.scrollHeight, behavior: "smooth" }); }, [state?.messages.length]);
  // Stable, so it runs only when the list appears: the panel opened, the tab switched, the expanded stage collapsed.
  const showLastMessage = useCallback((node: HTMLDivElement | null) => {
    chatList.current = node;
    if (node) node.scrollTop = node.scrollHeight;
  }, []);
  useEffect(() => {
    const syncMedia = () => {
      setMic(room.localParticipant.isMicrophoneEnabled);
      setCam(room.localParticipant.isCameraEnabled);
      if (!room.localParticipant.isCameraEnabled) { cameraProcessor.current = null; appliedBackgroundUrl.current = null; }
      // What to restore after a lost connection. A disconnect takes the tracks down too, in one go and still «connected»:
      // looking a moment later tells it from the member's own click.
      queueMicrotask(() => {
        if (room.state === ConnectionState.Connected) onMedia({ microphone: room.localParticipant.isMicrophoneEnabled, camera: room.localParticipant.isCameraEnabled });
      });
    };
    // Muted and unmuted too: the teacher's «Выключить звук» mutes the track without unpublishing it.
    const events = [RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted] as const;
    for (const event of events) room.on(event, syncMedia);
    return () => { for (const event of events) room.off(event, syncMedia); };
  }, [room, onMedia]);

  async function action(path: string, body: Record<string, unknown>, loading = "") {
    setBusy(loading); setError("");
    try { const result = await api(path, body); await refresh(); return result; }
    catch (cause) {
      const failure = cause instanceof Error ? cause as ApiError : null;
      if (failure && path === "annotations" && (failure.code === "forbidden" || failure.status === 403)) { toast.info(failure.message, { id: "annotation-permission" }); void refresh(); }
      else setError(failure ? failure.message : "Ошибка");
      return null;
    }
    finally { setBusy(""); }
  }

  async function toggleMic() {
    try { await room.localParticipant.setMicrophoneEnabled(!mic); setMic(!mic); }
    catch { setError("Нет доступа к микрофону"); }
  }
  const applyCurrentBackground = useCallback(() => {
    backgroundQueue.current = backgroundQueue.current.catch(() => {}).then(async () => {
      const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
      if (!(track instanceof LocalVideoTrack)) return;
      const selected = backgroundRef.current;
      if (selected?.url === appliedBackgroundUrl.current) return;
      try {
        if (selected) {
          if (cameraProcessor.current) await cameraProcessor.current.switchBackground(selected.url);
          else {
            const processor = createStableBackgroundProcessor(selected.url, setError);
            await track.setProcessor(processor);
            cameraProcessor.current = processor;
          }
          appliedBackgroundUrl.current = selected.url;
        } else if (cameraProcessor.current) {
          await track.stopProcessor();
          cameraProcessor.current = null;
          appliedBackgroundUrl.current = null;
        }
      } catch (cause) {
        await track.stopProcessor().catch(() => {});
        cameraProcessor.current = null;
        appliedBackgroundUrl.current = null;
        setError(cause instanceof Error ? cause.message : "Не удалось применить фон");
      }
    });
    return backgroundQueue.current;
  }, [room]);

  const startCamera = useCallback(async () => {
    if (cameraStarting.current || room.localParticipant.isCameraEnabled) return;
    cameraStarting.current = true;
    setCameraBusy(true);
    let processor: StableBackgroundProcessor | null = null;
    try {
      const selected = backgroundRef.current;
      if (selected) {
        try { processor = createStableBackgroundProcessor(selected.url, setError); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Обработка фона недоступна"); }
      }
      // A touch device names the side; a computer opens its default camera as before.
      const capture = coarseRef.current ? { facingMode: facingRef.current } : undefined;
      try { await room.localParticipant.setCameraEnabled(true, processor ? { ...capture, processor } : capture); }
      catch (cause) {
        if (!processor) throw cause;
        await processor.destroy().catch(() => {});
        processor = null;
        setError(cause instanceof Error ? cause.message : "Обработка фона недоступна");
        await room.localParticipant.setCameraEnabled(true, capture);
      }
      cameraProcessor.current = processor;
      appliedBackgroundUrl.current = processor ? selected?.url || null : null;
      setCam(true);
      if (backgroundRef.current?.url !== selected?.url) await applyCurrentBackground();
    } catch (cause) {
      if (processor) void processor.destroy();
      setError(cause instanceof Error ? cause.message : "Нет доступа к камере");
    } finally {
      cameraStarting.current = false;
      setCameraBusy(false);
    }
  }, [room, applyCurrentBackground]);

  useEffect(() => {
    if (!initialCamera || !canPublish) return;
    const connected = () => { void startCamera(); };
    if (room.state === ConnectionState.Connected) connected();
    else room.on(RoomEvent.Connected, connected);
    return () => { room.off(RoomEvent.Connected, connected); };
  }, [room, initialCamera, canPublish, startCamera]);

  useEffect(() => {
    if (previousBackground.current?.url === background?.url) return;
    previousBackground.current = background;
    void applyCurrentBackground();
  }, [background, applyCurrentBackground]);

  const turnCameraOff = useCallback(() => { void room.localParticipant.setCameraEnabled(false); }, [room]);
  useWeakLinkHint(room, cam, turnCameraOff);
  useMicSilence(room, mic && !away);
  useCallQuality(room, id);

  async function toggleCam() {
    if (!cam) { await startCamera(); return; }
    setCameraBusy(true);
    try {
      await room.localParticipant.setCameraEnabled(false);
      cameraProcessor.current = null;
      appliedBackgroundUrl.current = null;
      setCam(false);
    } catch { setError("Не удалось выключить камеру"); }
    finally { setCameraBusy(false); }
  }

  // The other side of a phone. restartTrack stops the running camera before it opens the other one (a phone cannot hold
  // both), so a failure brings the old side back, or turns the camera off if even that fails. Queued with the background
  // changes so the two never restart the track at once. The side then survives turning the camera off and on: LiveKit
  // reopens it with the last constraints.
  async function flipCamera() {
    const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    if (!(track instanceof LocalVideoTrack) || cameraBusy) return;
    setCameraBusy(true);
    const from = facingRef.current;
    const to = oppositeFacing(from);
    // Without the size restartTrack would drop the 720p of the first start.
    const resolution = room.options.videoCaptureDefaults?.resolution;
    const flip = backgroundQueue.current.catch(() => {}).then(async () => {
      try {
        await track.restartTrack({ facingMode: to, resolution });
        facingRef.current = to;
        setFacing(to);
      } catch {
        try {
          await track.restartTrack({ facingMode: from, resolution });
          setError("Не удалось переключить камеру");
        } catch {
          await room.localParticipant.setCameraEnabled(false).catch(() => {});
          cameraProcessor.current = null;
          appliedBackgroundUrl.current = null;
          setCam(false);
          setError("Камера отключилась: не удалось переключить камеру");
        }
      }
    });
    backgroundQueue.current = flip;
    try { await flip; } finally { setCameraBusy(false); }
  }

  const stopShare = useCallback(async () => {
    if (stoppingShare.current) return;
    stoppingShare.current = true;
    setBusy("share");
    toast.dismiss("presenter-share");
    try {
      await room.localParticipant.setScreenShareEnabled(false);
      if (!endedRef.current) await api("share", { action: "stop" });
      if (!endedRef.current) await refresh();
    } catch (cause) { if (!endedRef.current) setError(cause instanceof Error ? cause.message : "Не удалось остановить демонстрацию"); }
    finally {
      stoppingShare.current = false;
      setBusy("");
    }
  }, [room, api, refresh]);

  async function toggleShare() {
    if (isSharing) { await stopShare(); return; }
    if (role !== "host" && myShareRequest?.status !== "approved") {
      setError("Сначала дождитесь разрешения ведущего");
      return;
    }
    if (state?.room.activeShareOwner && state.room.activeShareOwner !== joined.member.id) {
      setError("Другой участник уже показывает экран");
      return;
    }
    setBusy("share"); setError("");
    let createdTracks: Awaited<ReturnType<typeof room.localParticipant.createScreenTracks>> = [];
    let reserved = false;
    try {
      {
        const Controller = (window as Window & { CaptureController?: new () => FocusController }).CaptureController;
        let controller: FocusController | undefined;
        // Stay on this tab after picking (Chrome/Edge): hosts run the room from here, and a presenter opens the PiP window here with one more click.
        if ((role === "host" || pipSupported) && Controller && "setFocusBehavior" in Controller.prototype) {
          try {
            controller = new Controller();
            controller.setFocusBehavior("no-focus-change");
          } catch { controller = undefined; }
        }
        // surfaceSwitching: Chrome's «Поделиться этой вкладкой» swaps the source without a new share, so the marks stay.
        createdTracks = await room.localParticipant.createScreenTracks({ selfBrowserSurface: "exclude", surfaceSwitching: "include", controller });
      }
      const video = createdTracks.find((track) => track.kind === Track.Kind.Video)?.mediaStreamTrack;
      const surface = readDisplaySurface(video);
      const ratio = readAspectRatio(video);
      const started = await api("share", { action: "start", ...(role === "host" ? {} : { requestId: myShareRequest?.id }) });
      reserved = true;
      if (typeof started.shareId === "string") setOwnShare({ shareId: started.shareId, surface });
      for (const track of createdTracks) await room.localParticipant.publishTrack(track);
      await refresh();
      announceShare(surface, ratio);
    } catch (cause) {
      stoppingShare.current = true;
      await room.localParticipant.setScreenShareEnabled(false).catch(() => {});
      createdTracks.forEach((track) => track.stop());
      if (reserved) await api("share", { action: "stop" }).catch(() => {});
      stoppingShare.current = false;
      await refresh();
      setError(cause instanceof Error ? cause.message : "Не удалось показать экран");
    } finally { setBusy(""); }
  }

  // The toast action is a click: requestWindow gets its user activation.
  function announceShare(surface: DisplaySurface, ratio: number) {
    if (pipSupported) toast("Вы показываете экран", { id: "presenter-share", duration: 20000, description: "Откройте окно пометок — оно будет поверх других окон, и вы увидите пометки участников.", action: { label: "Открыть окно пометок", onClick: () => openPipWindow(pipFallbackSize(ratio, surface === "monitor")) } });
    else toast("Вы показываете экран", { id: "presenter-share", duration: 10000, description: "Пометки участников видны на этой вкладке; их число появится в заголовке вкладки." });
  }

  function openPip() {
    toast.dismiss("presenter-share");
    openPipWindow(pipFallbackSize(readAspectRatio(activeScreen?.publication.track?.mediaStreamTrack), ownSurface === "monitor"));
  }

  function togglePip() {
    if (pipWindow) closePip();
    else openPip();
  }

  useEffect(() => {
    const unpublished = (publication: LocalTrackPublication) => {
      if (publication.source !== Track.Source.ScreenShare || stoppingShare.current || endedRef.current) return;
      // Taken down by a lost connection: joining again ends the share on the server.
      queueMicrotask(() => { if (room.state !== ConnectionState.Disconnected) void stopShare(); });
    };
    room.on(RoomEvent.LocalTrackUnpublished, unpublished);
    return () => { room.off(RoomEvent.LocalTrackUnpublished, unpublished); };
  }, [room, stopShare]);

  async function sendMessage(event: FormEvent) {
    event.preventDefault();
    const body = message.trim();
    if (!body) return;
    const result = await action("message", { body }, "message");
    if (result) setMessage("");
  }

  function insertEmoji(emoji: string) {
    const input = messageInput.current;
    const start = input?.selectionStart ?? message.length;
    const end = input?.selectionEnd ?? start;
    if (message.length - (end - start) + emoji.length > 1000) return;
    setMessage(message.slice(0, start) + emoji + message.slice(end));
    setEmojiOpen(false);
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }
  function toggleRecording() {
    void action("recording", { action: recordingStatus === "recording" ? "stop" : "start" }, "recording");
  }

  async function copyGuestLink() {
    try { await navigator.clipboard.writeText(joined.guestUrl); }
    catch { setError("Не удалось скопировать ссылку"); }
  }

  async function endConference() {
    if (!window.confirm("Закончить конференцию для всех участников?")) return;
    setBusy("end"); setError("");
    try {
      await api("end", {});
      endedRef.current = true;
      room.disconnect();
      onEnded();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось закончить конференцию"); }
    finally { setBusy(""); }
  }

  function renderParticipantTile(person: RoomState["members"][number], layout: TileLayout) {
    const camera = cameras.find((track) => track.participant.identity === person.id);
    return <ParticipantTile key={person.id} name={person.name} self={person.id === joined.member.id} raisedHand={Boolean(person.raised_hand)} canSpeak={person.role !== "viewer"}
      participant={participants.find((item) => item.identity === person.id)} camera={camera?.publication} layout={layout} />;
  }

  function annotationNote(person: RoomState["members"][number]) {
    if (person.role === "host") return "";
    const level = accessLevel(person, access);
    const share = level === "allowed" || level === "presenter" ? " · может рисовать" : level === "paused" ? " · пометки на паузе" : "";
    return share + (workspaceOpen && person.board_draw ? " · у доски" : "");
  }

  function renderParticipantList() {
    return <>
      {role === "host" && state && <Button variant="secondary" size="sm" disabled={busy === "annotationAccess"} className="mb-3 w-full bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)]" title={state.room.annotationsEnabled ? "Выключить — рисовать смогут только ведущий и докладчик" : "Включить пометки для участников с разрешением"} onClick={() => void action("annotations", { action: "setAccess", enabled: !state.room.annotationsEnabled }, "annotationAccess")}>Пометки участников: {state.room.annotationsEnabled ? "включены" : "выключены"}</Button>}
      {role === "host" && approvedShareRequest && <div className="mb-3 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm">
        <p>Показ разрешён: {approvedShareRequest.name}</p>
        <Button size="sm" variant="secondary" disabled={busy === "shareRequest"} className="mt-2" onClick={() => void action("share-requests", { action: "revoke", requestId: approvedShareRequest.id }, "shareRequest")}>Отозвать разрешение</Button>
      </div>}
      {role === "host" && pendingShareRequests.length > 0 && <div className="mb-4 space-y-2 rounded-xl border border-primary/30 bg-primary/10 p-3">
        <p className="text-sm font-semibold text-[var(--teal-text)]">Запросы на показ экрана</p>
        {pendingShareRequests.map((shareRequest) => <div key={shareRequest.id} className="rounded-lg bg-[var(--panel-soft)] p-2">
          <p className="truncate text-sm">{shareRequest.name}</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" disabled={busy === "shareRequest" || Boolean(state?.room.activeShareId) || Boolean(approvedShareRequest)} onClick={() => void action("share-requests", { action: "approve", requestId: shareRequest.id }, "shareRequest")}>Разрешить</Button>
            <Button size="sm" variant="secondary" disabled={busy === "shareRequest"} onClick={() => void action("share-requests", { action: "deny", requestId: shareRequest.id }, "shareRequest")}>Отклонить</Button>
          </div>
        </div>)}
      </div>}
      <p className="px-2 pb-2 text-xs uppercase tracking-[.12em] text-muted-foreground">В комнате · {visibleMembers.length}</p>
      {visibleMembers.map((person) => <div key={person.id} className="mb-2 rounded-xl bg-[var(--panel-soft)] p-3">
        <div className="flex items-center gap-2"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/20 text-sm font-semibold text-[var(--teal-text)]">{person.name.charAt(0).toUpperCase()}</span><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{person.name}{person.id === joined.member.id ? " (вы)" : ""}</p><p className="text-xs text-muted-foreground">{person.role === "host" ? "Ведущий" : person.role === "speaker" ? "Выступающий" : "Зритель"}{person.raised_hand ? " · поднял руку" : ""}{annotationNote(person)}</p></div>{activeShareId && <AuthorMarks sync={sync} shareId={activeShareId} authorId={person.id} canModerate={canModerateShare} />}</div>
        {role === "host" && person.id !== joined.member.id && <div className="mt-3 flex flex-wrap gap-1.5">
          {joined.kind === "webinar" && <Button size="xs" variant="secondary" onClick={() => void action(`members/${person.id}`, { action: "role", role: person.role === "viewer" ? "speaker" : "viewer" })}>{person.role === "viewer" ? "На сцену" : "В зрители"}</Button>}
          <Button size="xs" variant="secondary" onClick={() => void action(`members/${person.id}`, { action: "annotation", enabled: !person.can_annotate })}>{person.can_annotate ? "Запретить пометки" : "Разрешить пометки"}</Button>
          {view && <Button size="xs" variant="secondary" title={person.board_draw ? "Ученик больше не сможет рисовать на доске и в материалах" : "Ученик сможет рисовать на доске и в материалах"} onClick={() => void action(`members/${person.id}`, { action: "board", enabled: !person.board_draw })}>{person.board_draw ? "Убрать от доски" : "К доске"}</Button>}
          <Button size="xs" variant="secondary" onClick={() => void action(`members/${person.id}`, { action: "mute" })}>Выключить звук</Button>
          <Button size="xs" variant="destructive" onClick={() => { if (confirm(`Удалить участника ${person.name}?`)) void action(`members/${person.id}`, { action: "remove" }); }}>Удалить</Button>
        </div>}
      </div>)}
      {activeShareId && <DepartedAuthors sync={sync} shareId={activeShareId} presentIds={new Set(visibleMembers.map((person) => person.id))} canModerate={canModerateShare} />}
    </>;
  }

  function expandScreen() {
    if (!activeScreen || !state?.room.activeShareId) return;
    setExpandedStage(`share:${state.room.activeShareId}`);
  }

  function toggleWorkspace() {
    void workspace.act({ action: view?.open ? "close" : "open" }, view ? { open: !view.open } : undefined);
  }

  const recordingStatus = state?.recording?.status;
  const shareStatus = role !== "host" && ["pending", "approved", "denied"].includes(myShareRequest?.status || "") ? myShareRequest?.status === "pending" ? "Ждём ведущего" : myShareRequest?.status === "approved" ? "Показ разрешён" : "Ведущий отклонил" : null;
  // One message at a time, over the stage: it never pushes the stage down. ✕ closes whichever is shown.
  const shownConnection = connectionError && connectionError !== dismissed ? connectionError : "";
  const alertText = shownConnection || error || (offline ? "" : pollError);
  const closeAlert = () => { if (shownConnection) setDismissed(shownConnection); else { setError(""); setPollError(""); } };
  // «Ещё» gathers what the footer hides on narrow phones; in landscape (header hidden) also the guest link and «Закончить конференцию».
  const layerProps: PresentationLayerProps = { sync, selfId: joined.member.id, canDraw, canModerate: canModerateShare, armedByDefault: role === "host" || shareOwner, coarse, sharingScreen: isSharing };
  const shareActions = <>
    {workspaceOpen && <Button variant="secondary" size="icon-lg" title="Показать доску и материалы" aria-label="Показать доску и материалы" className={clusterButton} onClick={() => chooseStage("workspace")}><Presentation /></Button>}
    {shareOwner && <>
      {ownSurface === "monitor" && !mirrorGuard && <Button variant="secondary" size="icon-lg" title="Скрыть демонстрацию" aria-label="Скрыть демонстрацию" className={clusterButton} onClick={() => setSelfPreviewShareId(null)}><EyeOff /></Button>}
      {pipSupported && <Button variant="secondary" size="icon-lg" title="Окно пометок поверх экрана" aria-label="Окно пометок поверх экрана" aria-pressed={Boolean(pipWindow)} className={`${clusterButton} ${pipWindow ? "!bg-[#317b75]" : ""}`} onClick={togglePip}><PictureInPicture2 /></Button>}
    </>}
  </>;
  // The microphone's noise suppression: under the chevron by the microphone, in «Ещё» on phones. After a failure a click tries again.
  const noiseNote = noise.status === "unsupported" ? "Недоступно в этом браузере" : noise.status === "failed" ? "Не удалось включить — нажмите, чтобы повторить" : "";
  const noiseItem = <button type="button" role="switch" aria-checked={noise.status === "on"} disabled={noise.status === "unsupported"} className={moreItemClass} onClick={() => { if (noise.status === "failed") noise.retry(); else setNoiseWanted(noise.status !== "on"); }}>
    <AudioLines size={16} className="shrink-0" /><span className="min-w-0 flex-1">Шумоподавление{noiseNote && <span className="block text-xs text-muted-foreground">{noiseNote}</span>}</span>{noise.status === "on" && <Check size={16} className="shrink-0 text-[var(--teal-text)]" />}
  </button>;
  const deviceItems = <AudioDeviceMenu room={room} microphoneOn={mic} microphone={microphoneChoice} speakers={speakersChoice} />;
  const workspaceLabel = !view ? "Создать доску" : view.open ? "Закрыть доску" : "Открыть доску";
  const workspaceLayer: WorkspaceLayerProps = { hub, selfId: joined.member.id, canDraw: canDrawBoard, canModerate: role === "host", armedByDefault: role === "host", coarse, sharingScreen: isSharing };
  const workspaceHost: WorkspaceHostActions | null = role === "host" ? {
    // The server tells everyone to drop the board's marks; the teacher's own go at once.
    clearBoard: () => {
      if (!view) return;
      const prefix = boardRange(view.id).from;
      void workspace.act({ action: "boardClear" }).then((done) => { if (done) hub.reset(prefix); });
    },
    collapse: (part, collapsed) => void workspace.act({ action: "collapse", part, collapsed }, part === "board" ? { boardCollapsed: collapsed } : { docCollapsed: collapsed }),
    setAllDraw: (enabled) => void workspace.act({ action: "allDraw", enabled }, { allDraw: enabled }),
    selectDoc: (docId) => void workspace.act({ action: "docSelect", docId }),
    closeDoc: () => void workspace.act({ action: "docClose" }),
    deleteDoc: (docId, name) => { if (window.confirm(`Удалить «${name}»? Пометки на нём тоже пропадут.`)) void workspace.act({ action: "docDelete", docId }); },
    uploadFile: materials.start,
    cancelUpload: materials.cancel,
  } : null;

  return <main className="relative flex h-dvh touch-manipulation flex-col overflow-hidden bg-background text-foreground short:flex-row">
    <RoomAudioRenderer />
    <Toaster position="top-center" offset={{ top: "calc(env(safe-area-inset-top) + 16px)" }} mobileOffset={{ top: "calc(env(safe-area-inset-top) + 12px)" }} />
    {pipWindow && <PresenterPip key={shareOwner ? activeShareId : null} pipWindow={pipWindow} shareId={shareOwner ? activeShareId : null} trackRef={shareOwner ? activeScreen : undefined} surface={ownSurface} layer={layerProps} notice={pipNotice} onNotice={showPipNotice} />}
    {!expanded && <header className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] sm:min-h-16 sm:gap-3 sm:px-6 short:hidden">
      <div className="flex min-w-0 items-center gap-3"><span className="brand-mark !h-9 !w-9 shrink-0 !rounded-xl"><Video size={19} /></span><div className="min-w-0"><h1 className="truncate text-base font-semibold">{joined.kind === "webinar" ? "Вебинар" : "Встреча"}</h1><p className="truncate text-xs text-muted-foreground">{state ? `${visibleMembers.length} из 50 участников` : "Подключаемся…"}</p></div></div>
      <div className="flex shrink-0 items-center justify-end gap-2">
        <ThemeToggle compact className="max-sm:hidden" />
        {recordingStatus === "recording" && <span title="Идёт запись" className="flex items-center gap-2 rounded-full bg-rose-500/15 px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] sm:px-3"><span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" /><span className="hidden sm:inline">Идёт запись</span></span>}
        {recordingStatus === "processing" && <span title="Готовим запись" className="flex items-center gap-2 rounded-full bg-amber-400/15 px-2.5 py-1.5 text-xs text-[var(--warning-text)] sm:px-3"><span className="h-2 w-2 rounded-full bg-amber-300 sm:hidden" /><span className="hidden sm:inline">Готовим запись</span></span>}
        <Button variant="outline" size="sm" title="Ссылка для гостей" aria-label="Ссылка для гостей" className="border-border bg-secondary text-foreground hover:bg-accent hover:text-foreground" onClick={() => void copyGuestLink()}><Copy size={15} /><span className="hidden md:inline">Ссылка для гостей</span></Button>
        {role === "host" && <Button variant="destructive" size="sm" title="Закончить конференцию" aria-label="Закончить конференцию" disabled={busy === "end"} className="rounded-xl" onClick={() => void endConference()}><PhoneOff size={16} /><span className="hidden md:inline">Закончить конференцию</span></Button>}
      </div>
    </header>}

    <div className="relative flex min-h-0 min-w-0 flex-1">
      {(offline || !canPlayAudio) && <div role="status" className={`absolute inset-x-2 z-50 mx-auto flex w-fit max-w-[560px] items-center gap-3 rounded-xl bg-amber-300 px-4 py-2 text-sm font-medium text-[#10243a] shadow-2xl ${alertText ? expanded ? "top-28" : "top-16" : expanded ? "top-14" : "top-2"}`}>
        {offline ? <><span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-[#10243a]" />Связь прервалась, восстанавливаем…</> : <><span>Браузер не включил звук комнаты</span><Button size="sm" className="shrink-0" onClick={() => void startAudio()}><Volume2 size={16} />Включить звук</Button></>}
      </div>}
      {alertText && <div role="alert" className={`absolute inset-x-2 z-50 mx-auto flex max-w-[560px] items-center justify-between gap-3 rounded-xl bg-rose-500/95 py-1.5 pl-4 pr-1.5 text-sm text-white shadow-2xl ${expanded ? "top-14" : "top-2"} ${!expanded && panel ? "md:right-[368px] short:right-[348px]" : ""}`}><span className="min-w-0 break-words">{alertText}</span><Button variant="ghost" size="icon-sm" aria-label="Закрыть сообщение" className="shrink-0 text-white hover:bg-white/15 hover:text-white" onClick={closeAlert}><X size={16} /></Button></div>}
      <section className={`isolate flex min-w-0 flex-1 flex-col ${stage === "grid" ? "bg-[#0e192c] p-3 sm:p-5" : ""}`}>
        {stage === "workspace" && view ? <WorkspaceArea view={view} roomId={id} isHost={role === "host"} canDraw={canDrawBoard} coarse={coarse} members={tileMembers} renderTile={renderParticipantTile} renderParticipantList={renderParticipantList} layer={workspaceLayer} follow={follow} host={workspaceHost} upload={materials.upload} expanded={expanded} onExpand={() => setExpandedStage(`ws:${view.id}`)} onCollapse={() => setExpandedStage(null)} onShowShare={shareActive ? () => chooseStage("share") : undefined} />
        : stage === "share" && activeScreen && state ? <PresentationArea state={state} activeScreen={activeScreen} members={tileMembers} expanded={expanded} onExpand={expandScreen} onCollapse={() => setExpandedStage(null)} renderTile={renderParticipantTile} renderParticipantList={renderParticipantList} layerProps={layerProps} toolbarVisible={canDraw} actions={shareActions} placeholder={mirrorGuard && activeShareId ? <MirrorPlaceholder sync={sync} shareId={activeShareId} selfId={joined.member.id} pipSupported={pipSupported} pipOpen={Boolean(pipWindow)} onPip={togglePip} onShow={() => setSelfPreviewShareId(activeShareId)} /> : undefined} /> : <TileGrid members={tileMembers} renderTile={renderParticipantTile} />}
      </section>

      {!expanded && panel && <aside className="z-20 flex w-[min(360px,100%)] shrink-0 flex-col border-l border-border bg-card max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:shadow-2xl short:absolute short:inset-y-0 short:right-0 short:w-[min(340px,100%)] short:shadow-2xl">
        <Tabs value={panel} onValueChange={(value) => setPanel(value as "chat" | "people")} className="flex h-full min-h-0 flex-col gap-0">
          <div className="flex items-center justify-between border-b border-border px-4 py-3"><TabsList className="bg-secondary"><TabsTrigger value="chat">Чат</TabsTrigger><TabsTrigger value="people">Участники</TabsTrigger></TabsList><Button variant="ghost" size="icon" aria-label="Закрыть панель" className="text-[var(--text-subtle)] hover:bg-accent hover:text-foreground" onClick={() => setPanel(null)}><X /></Button></div>
          <TabsContent value="chat" className="flex min-h-0 flex-1 flex-col">
            <div ref={showLastMessage} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">{state?.messages.length ? state.messages.map((item) => <div key={item.id} className="space-y-1"><div className="flex items-baseline justify-between gap-2"><strong className="min-w-0 truncate text-sm text-[var(--teal-text)]">{item.name}</strong><span className="shrink-0 text-xs text-muted-foreground">{new Date(item.created_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</span></div><p className="break-words text-sm leading-relaxed text-foreground">{item.body}</p></div>) : <p className="pt-8 text-center text-sm text-muted-foreground">Сообщений пока нет</p>}</div>
            <form onSubmit={(event) => void sendMessage(event)} className="flex items-center gap-2 border-t border-border p-3">
              <input ref={messageInput} aria-label="Сообщение" maxLength={1000} enterKeyHint="send" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Написать сообщение…" className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-[var(--panel-soft)] px-3 text-base outline-none focus:border-primary md:text-sm pointer-coarse:text-base" />
              <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                <PopoverTrigger asChild><Button type="button" variant="secondary" size="icon-lg" title="Добавить смайлик" aria-label="Добавить смайлик" className="shrink-0 bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)]"><Smile size={19} /></Button></PopoverTrigger>
                <PopoverContent align="end" side="top" className="grid w-60 grid-cols-5 place-items-center gap-1 border-border bg-popover p-2">
                  {chatEmoji.map((emoji) => <button key={emoji} type="button" className="grid h-9 w-9 place-items-center rounded-md text-xl hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary" aria-label={`Вставить ${emoji}`} onClick={() => insertEmoji(emoji)}>{emoji}</button>)}
                </PopoverContent>
              </Popover>
              <Button type="submit" disabled={!message.trim() || busy === "message"} className="h-10 bg-primary text-primary-foreground hover:bg-[var(--primary-hover)]">Отправить</Button>
            </form>
          </TabsContent>
          <TabsContent value="people" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            {renderParticipantList()}
          </TabsContent>
        </Tabs>
      </aside>}
    </div>

    {!expanded && <footer className="flex min-h-[calc(3.5rem+env(safe-area-inset-bottom))] shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-2 pb-[env(safe-area-inset-bottom)] sm:min-h-[calc(72px+env(safe-area-inset-bottom))] sm:px-6 short:min-h-0 short:w-16 short:flex-col short:justify-start short:gap-1 short:border-l short:border-t-0 short:px-1 short:pt-2 short:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div className="hidden min-w-0 max-w-40 sm:block lg:max-w-56 short:hidden"><p className="truncate text-sm font-medium" title={joined.member.name}>{joined.member.name}</p><p className={`truncate text-xs ${shareStatus ? "text-[var(--teal-text)]" : "text-muted-foreground"}`}>{shareStatus ?? (role === "host" ? "Ведущий" : role === "speaker" ? "Выступающий" : "Зритель")}</p></div>
      {recordingStatus === "recording" && <span title="Идёт запись" className="hidden size-2.5 shrink-0 animate-pulse rounded-full bg-rose-400 short:block" />}
      <div className="-my-1 flex min-w-0 flex-1 items-center justify-center-safe gap-1 overflow-x-auto py-1 sm:gap-2 short:min-h-0 short:w-full short:flex-col short:justify-start short:gap-1 short:overflow-x-hidden short:overflow-y-auto">
        {canPublish && <>
          <Button variant="secondary" size="icon-lg" title={mic ? "Выключить микрофон" : "Включить микрофон"} aria-label={mic ? "Выключить микрофон" : "Включить микрофон"} disabled={away} className={`rounded-full bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)] ${railSize}`} onClick={() => void toggleMic()}>{mic ? <Mic /> : <MicOff />}</Button>
          <Popover>
            <PopoverTrigger asChild><Button variant="secondary" size="icon-xs" title="Настройки микрофона" aria-label="Настройки микрофона" className="relative z-10 -ml-4 self-end rounded-full bg-[var(--control)] text-foreground ring-2 ring-[#15243a] hover:bg-[var(--control-hover)] max-sm:hidden short:hidden"><ChevronUp /></Button></PopoverTrigger>
            <PopoverContent side="top" align="start" collisionPadding={8} className="max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto border-border bg-popover p-1.5 text-foreground">{deviceItems}{noiseItem}</PopoverContent>
          </Popover>
          <Button variant="secondary" size="icon-lg" title={cam ? "Выключить камеру" : "Включить камеру"} aria-label={cam ? "Выключить камеру" : "Включить камеру"} disabled={cameraBusy || away} className={`rounded-full bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)] ${railSize}`} onClick={() => void toggleCam()}>{cam ? <Video /> : <VideoOff />}</Button>
          {canFlip && <Button variant="secondary" size="icon-lg" title={flipLabel(facing)} aria-label={flipLabel(facing)} disabled={cameraBusy} className={`rounded-full bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)] ${railSize}`} onClick={() => void flipCamera()}><SwitchCamera /></Button>}
          <div className="max-sm:hidden short:hidden"><BackgroundPicker background={background} onChange={onBackgroundChange} onError={setError} compact /></div>
          {canShareScreen && <Button variant="secondary" size="icon-lg" title={isSharing ? "Остановить демонстрацию" : role === "host" || myShareRequest?.status === "approved" ? "Показать экран" : myShareRequest?.status === "pending" ? "Отменить запрос на показ" : myShareRequest?.status === "active" ? "Подключаем показ" : "Запросить показ экрана"} aria-label={isSharing ? "Остановить демонстрацию" : role === "host" || myShareRequest?.status === "approved" ? "Показать экран" : myShareRequest?.status === "pending" ? "Отменить запрос на показ" : myShareRequest?.status === "active" ? "Подключаем показ" : "Запросить показ экрана"} disabled={busy === "share" || busy === "shareRequest" || (role !== "host" && myShareRequest?.status === "active" && !isSharing)} className={`rounded-full hover:bg-[var(--control-hover)] ${railSize} ${isSharing || myShareRequest?.status === "approved" ? "!bg-[var(--control-active)] !text-[var(--control-active-foreground)]" : "bg-[var(--control)] text-foreground"}`} onClick={() => {
            if (isSharing || role === "host" || myShareRequest?.status === "approved") void toggleShare();
            else if (myShareRequest?.status === "pending") void action("share-requests", { action: "cancel", requestId: myShareRequest.id }, "shareRequest");
            else void action("share-requests", { action: "request" }, "shareRequest");
          }}>{isSharing ? <MonitorX /> : <MonitorUp />}</Button>}
        </>}
        <Button variant="secondary" size="icon-lg" title="Поднять или опустить руку" aria-label="Поднять или опустить руку" className={`rounded-full text-foreground hover:bg-[var(--control-hover)] ${railSize} ${self?.raised_hand ? "bg-amber-500/40" : "bg-[var(--control)]"}`} onClick={() => void action("hand", {})}><Hand /></Button>
        <Button variant="secondary" size="icon-lg" title="Чат" aria-label="Чат" aria-pressed={panel === "chat"} className={`rounded-full bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)] ${railSize}`} onClick={() => setPanel(panel === "chat" ? null : "chat")}><MessageSquare /></Button>
        <Button variant="secondary" size="icon-lg" title={pendingShareRequests.length ? `Участники, запросов на показ: ${pendingShareRequests.length}` : "Участники"} aria-label={pendingShareRequests.length ? `Участники, запросов на показ: ${pendingShareRequests.length}` : "Участники"} aria-pressed={panel === "people"} className={`relative rounded-full bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)] ${railSize}`} onClick={() => setPanel(panel === "people" ? null : "people")}><Users />{role === "host" && pendingShareRequests.length > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">{pendingShareRequests.length}</span>}</Button>
        {role === "host" && <Button variant="secondary" size="lg" title={workspaceLabel} aria-label={workspaceLabel} aria-pressed={workspaceOpen} className={`h-10 rounded-full hover:bg-[var(--control-hover)] max-sm:hidden max-lg:size-10 max-lg:px-0 short:hidden ${workspaceOpen ? "!bg-[var(--control-active)] !text-[var(--control-active-foreground)]" : "bg-[var(--control)] text-foreground"}`} onClick={toggleWorkspace}><Presentation /><span className="max-lg:hidden">{workspaceLabel}</span></Button>}
        {role === "host" && <Button variant="secondary" size="icon-lg" title={recordingStatus === "recording" ? "Остановить запись" : "Начать запись"} aria-label={recordingStatus === "recording" ? "Остановить запись" : "Начать запись"} disabled={busy === "recording" || recordingStatus === "processing"} className={`rounded-full text-foreground hover:bg-[var(--control-hover)] max-sm:hidden short:hidden ${recordingStatus === "recording" ? "bg-rose-500/40" : "bg-[var(--control)]"}`} onClick={toggleRecording}><Radio /></Button>}
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild><Button variant="secondary" size="icon-lg" title="Ещё" aria-label="Ещё" className={`rounded-full bg-[var(--control)] text-foreground hover:bg-[var(--control-hover)] ${railSize} sm:hidden short:inline-flex`}><Ellipsis /></Button></PopoverTrigger>
          <PopoverContent side={isShort ? "left" : "top"} align="end" collisionPadding={8} className="max-h-(--radix-popover-content-available-height) w-64 overflow-y-auto border-border bg-popover p-1.5 text-foreground">
            <ThemeToggle className="mb-1 w-full justify-start border-0 bg-transparent sm:hidden short:flex" />
            {canPublish && <div className="px-1.5 py-1"><BackgroundPicker background={background} onChange={onBackgroundChange} onError={setError} /></div>}
            {canPublish && <div className="sm:hidden short:block">{deviceItems}{noiseItem}</div>}
            {shareStatus && <p className="px-3 py-1.5 text-xs text-[var(--text-subtle)]">{shareStatus}</p>}
            {role === "host" && <button type="button" className={`${moreItemClass} sm:hidden short:flex`} onClick={() => { setMoreOpen(false); toggleWorkspace(); }}><Presentation size={16} />{workspaceLabel}</button>}
            {role === "host" && <button type="button" disabled={busy === "recording" || recordingStatus === "processing"} className={moreItemClass} onClick={() => { setMoreOpen(false); toggleRecording(); }}><Radio size={16} />{recordingStatus === "recording" ? "Остановить запись" : recordingStatus === "processing" ? "Готовим запись" : "Начать запись"}</button>}
            {state?.recording?.url && <a href={state.recording.url} target="_blank" rel="noreferrer" className={moreItemClass} onClick={() => setMoreOpen(false)}><ExternalLink size={16} />Открыть запись</a>}
            <button type="button" className={`${moreItemClass} hidden short:flex`} onClick={() => { setMoreOpen(false); void copyGuestLink(); }}><Copy size={16} />Ссылка для гостей</button>
            {role === "host" && <button type="button" disabled={busy === "end"} className={`${moreItemClass} hidden text-[var(--danger-text)] short:flex`} onClick={() => { setMoreOpen(false); void endConference(); }}><PhoneOff size={16} />Закончить конференцию</button>}
          </PopoverContent>
        </Popover>
      </div>
      <div className="flex items-center gap-2 short:flex-col">
        {state?.recording?.url && <a href={state.recording.url} target="_blank" rel="noreferrer" className="hidden text-xs text-[var(--teal-text)] underline sm:inline short:hidden">Открыть запись</a>}
        {role !== "host" && <Button variant="destructive" size="sm" title="Выйти" aria-label="Выйти" className={`h-10 rounded-full px-4 ${railSize}`} onClick={() => { room.disconnect(); onLeave(); }}><PhoneOff size={16} /><span className="hidden sm:inline short:hidden">Выйти</span></Button>}
      </div>
    </footer>}
  </main>;
}
