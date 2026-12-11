import { mergeIntervals } from "./intervals";

export default {
  fetch(): Response {
    return Response.json({
      ok: true,
      merged: mergeIntervals([
        [1, 3],
        [2, 4],
      ]),
    });
  },
};
