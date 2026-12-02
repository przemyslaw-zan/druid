import { resolveSelection, type Account, type AccountInWorld, type Selection } from '@druid/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

const SELECTION_KEY = ['selection'];

export interface SelectionState {
  /** The saved accounts; empty while they load. */
  accounts: Account[];
  /** Whether the accounts and the last selection have both loaded. */
  ready: boolean;
  /** The account and world every tab shows; null without an account that plays a world. */
  current: AccountInWorld | null;
  /** Shows another account or world, and remembers it for the next launch. */
  select: (selection: Selection) => void;
  /** Remembering the last choice failed; it is still shown. */
  saveFailed: boolean;
  /** Why the accounts couldn't be loaded; null while they load or once they have. */
  error: Error | null;
}

/**
 * The account and world the UI shows, chosen above the tabs. The server keeps the last
 * choice between launches; until there is one, the first account and its first world.
 */
export function useSelection(): SelectionState {
  const queryClient = useQueryClient();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts });
  const saved = useQuery({ queryKey: SELECTION_KEY, queryFn: api.getSelection });
  const save = useMutation({
    mutationFn: api.saveSelection,
    onMutate: async (next: Selection) => {
      await queryClient.cancelQueries({ queryKey: SELECTION_KEY });
      queryClient.setQueryData(SELECTION_KEY, next);
    },
  });
  const list = accounts.data ?? [];
  // A selection that can't be read is no selection: the first account is shown.
  const ready = accounts.isSuccess && !saved.isPending;
  return {
    accounts: list,
    ready,
    current: ready ? resolveSelection(list, saved.data ?? null) : null,
    select: (selection) => save.mutate(selection),
    saveFailed: save.isError,
    error: accounts.error,
  };
}
