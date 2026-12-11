export const CAMERA_EVENT = "routara-camera"

export type CameraAction =
  | "left"
  | "right"
  | "up"
  | "down"
  | "zoomIn"
  | "zoomOut"
  | "reset"
  | "auto"
  | "cinematic"
  | "isometric"
  | "top"
  | "free"
  | "follow"

/** Dispatch a camera command to whichever 3D warehouse canvas is mounted. */
export function sendCamera(action: CameraAction) {
  window.dispatchEvent(new CustomEvent(CAMERA_EVENT, { detail: { action } }))
}
