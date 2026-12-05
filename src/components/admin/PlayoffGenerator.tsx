'use client';

import PlayoffBracketManager from '@/components/playoffs/PlayoffBracketManager';
import { isPlayoffMatch, PlayoffMatchNode } from '@/lib/playoffBracket';

interface Props {
  tournamentId: string;
  categoryId: string | null;
  defaultBestOfSets?: number;
  tablaGeneral: any[];
  onMatchesGenerated: () => void;
  matches: any[];
  playoffMatches?: PlayoffMatchNode[];
}

export default function PlayoffGenerator({
  tournamentId,
  categoryId,
  defaultBestOfSets = 3,
  tablaGeneral,
  onMatchesGenerated,
  matches,
  playoffMatches,
}: Props) {
  const resolvedPlayoffs: PlayoffMatchNode[] =
    playoffMatches ?? (matches.filter((m) => isPlayoffMatch(m)) as PlayoffMatchNode[]);
  const regularMatches = matches.filter((m) => !isPlayoffMatch(m));

  return (
    <PlayoffBracketManager
      tournamentId={tournamentId}
      categoryId={categoryId}
      defaultBestOfSets={defaultBestOfSets}
      tablaGeneral={tablaGeneral}
      regularMatches={regularMatches}
      playoffMatches={resolvedPlayoffs}
      onRefresh={onMatchesGenerated}
    />
  );
}
