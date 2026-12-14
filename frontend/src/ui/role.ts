import { useMatch } from 'react-router-dom';

/** Where we are: which campaign, and whether viewing as the DM or as a player. Derived from the URL. */
export function useRole() {
  const dm = useMatch('/c/:cid/dm/*');
  const pl = useMatch('/c/:cid/p/:pid/*');
  const any = useMatch('/c/:cid/*');
  const cid = Number((dm ?? pl ?? any)?.params.cid) || null;
  const pid = pl ? Number(pl.params.pid) : null;
  return { cid, pid, isDm: !!dm, isPlayer: !!pl };
}
