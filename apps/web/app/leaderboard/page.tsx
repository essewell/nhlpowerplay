import type { Metadata } from "next";
import { BoardView } from "../../components/board/BoardView.tsx";
import { t } from "../../lib/copy.ts";

export const metadata: Metadata = { title: t("board.title") };

export default function LeaderboardPage() {
  return <BoardView />;
}
