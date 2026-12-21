import api from '../../utils/api';
import { notify } from '../../utils/notify';

/** Toast options with "Rückgängig" for an answer of POST /api/films/entries/:id/rewatch; `onDone` runs after the undo. */
export function rewatchUndo(animeId, answer, onDone) {
  if (!answer?.undo_token) return {};
  return {
    action: {
      onClick: async () => {
        try {
          await api.post(`/api/films/entries/${animeId}/rewatch`, { undo_token: answer.undo_token });
          await onDone?.();
        } catch (err) {
          notify.error(err);
        }
      }
    }
  };
}
