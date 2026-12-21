// Coming back to the room by itself after the connection is lost for good. LiveKit first tries on its own (about 45 s,
// with the token it has); after that the page joins again through our server, which knows whether the lesson goes on and
// gives a fresh LiveKit token (the first one lives an hour, lessons are longer).

export type RejoinStop = "left" | "removed" | "elsewhere" | "ended" | "refused";
export type RejoinStep = { retry: true } | { retry: false; stop: RejoinStop };

// LiveKit's DisconnectReason, by number: this file is also run by plain Node in the tests.
const CLIENT_INITIATED = 1, DUPLICATE_IDENTITY = 2, PARTICIPANT_REMOVED = 4;

// A deleted or closed room is not the end by itself (LiveKit was restarted, the room stood empty): the server answers
// 410 when the teacher has ended the lesson.
export function afterDisconnect(reason: number | undefined): RejoinStep {
  if (reason === CLIENT_INITIATED) return { retry: false, stop: "left" };
  if (reason === DUPLICATE_IDENTITY) return { retry: false, stop: "elsewhere" };
  if (reason === PARTICIPANT_REMOVED) return { retry: false, stop: "removed" };
  return { retry: true };
}

// status: the answer of POST /join, or null when there was none (no network).
export function afterJoinFailure(status: number | null): RejoinStep {
  if (status === 410) return { retry: false, stop: "ended" };
  if (status === 400 || status === 401 || status === 403 || status === 404) return { retry: false, stop: "refused" };
  return { retry: true };
}

const DELAYS = [500, 2000, 3000, 6000, 10000];
const JITTER = 1000;

// Never gives up while the page is open: a student's Wi-Fi can be gone for minutes. random: 0…1, so that a whole class
// does not come back in the same instant.
export function rejoinDelay(attempt: number, random: number): number {
  return DELAYS[Math.min(Math.max(0, attempt), DELAYS.length - 1)] + Math.round(JITTER * random);
}

export function stopMessage(stop: RejoinStop): string {
  if (stop === "removed") return "Ведущий удалил вас из комнаты.";
  if (stop === "elsewhere") return "Вы вошли в эту комнату на другой вкладке или устройстве.";
  if (stop === "refused") return "Не удалось вернуться в комнату. Обновите страницу, чтобы войти снова.";
  return "";
}
