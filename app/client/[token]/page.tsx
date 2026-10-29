import Link from "next/link";
import { getLocale, getTranslations, getFormatter } from "next-intl/server";
import { LanguageSelect } from "@/components/app/language-select";
import { getTextDirection } from "@/i18n/config";
import { formatDisplayDate } from "@/i18n/format";
import {
  CalendarDots,
  StackSimple,
} from "@phosphor-icons/react/dist/ssr";
import { notFound } from "next/navigation";

import { ClientBoardTasks } from "@/components/projects/client-board-tasks";
import {
  ClientStatusUpdates,
  type ClientStatusUpdate,
} from "@/components/projects/client-status-updates";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { getPublicProjectBoard } from "@/lib/data";

// A shared board is a capability URL — keep it out of search indexes even if
// the link ever lands on a crawlable page.
export const metadata = {
  robots: { index: false, follow: false },
};

export default async function ClientProjectBoardPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const t = await getTranslations("ClientBoard");
  const locale = await getLocale();
  const format = await getFormatter();
  const dateLabel = (value: Date | null, fallback?: string) =>
    formatDisplayDate(value, locale, fallback);
  const { token } = await params;
  const publicBoard = await getPublicProjectBoard(token);

  if (!publicBoard) {
    notFound();
  }

  const { showBoard, showDescription, showCommits } = publicBoard.project;

  const taskCounts = {
    open: publicBoard.tasks.filter((task) => !task.isTerminal).length,
    done: publicBoard.tasks.filter((task) => task.isTerminal).length,
  };
  // Echo the project's set color on the public hero — a leading-edge accent plus a
  // soft wash — instead of the neutral grey panel. Matches the projects list.
  const accentStyle = publicBoard.project.color
    ? {
        borderInlineStartWidth: 3,
        borderInlineStartColor: publicBoard.project.color,
        backgroundColor: `color-mix(in srgb, ${publicBoard.project.color} 8%, transparent)`,
      }
    : undefined;
  const formattedUpdates: ClientStatusUpdate[] = publicBoard.statusUpdates.map(
    (update) => ({
      id: update.id,
      taskTitle: update.taskTitle,
      summary: update.summary,
      dayKey: update.createdAt.toISOString().slice(0, 10),
      dayLabel: dateLabel(update.createdAt),
      timeLabel: format.dateTime(update.createdAt, {
        hour: "2-digit",
        minute: "2-digit",
      }),
    }),
  );

  return (
    <main dir={getTextDirection(locale)} className="mx-auto flex min-h-dvh w-full max-w-360 flex-col px-4 py-4 sm:px-5 sm:py-5 lg:px-6 lg:py-6">
      <div className="mb-3 flex flex-wrap items-center justify-end gap-3">
        <LanguageSelect />
        <div className="rounded-md border border-border bg-surface p-0.5">
          <ThemeToggle />
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <section className="ui-panel p-5 sm:p-6" style={accentStyle}>
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-3xl space-y-3">
              <div className="inline-flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-foreground">
                <StackSimple className="size-4" />
                {t("title")}
              </div>

              <div>
                <h1 className="text-3xl font-medium tracking-tighter text-foreground sm:text-[40px]">
                  <bdi>{publicBoard.project.name}</bdi>
                </h1>
                <p className="mt-2 max-w-3xl text-[13px] leading-6 text-muted sm:text-[15px]">
                  {publicBoard.project.summary ||
                    t("summary")}
                </p>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] uppercase tracking-[0.04em] text-muted">
                <span>{t(`statuses.${publicBoard.project.status}`)}</span>
                <span><bdi>{publicBoard.project.clientName || t("shared")}</bdi></span>
                <span>{dateLabel(publicBoard.project.deadline, t("noDeadline"))}</span>
              </div>
            </div>

            <div className="ui-panel-soft grid gap-3 px-4 py-3 sm:min-w-60">
              {showBoard ? (
                <>
                  <div>
                    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-muted">
                      {t("open")}
                    </p>
                    <p className="mt-1 font-mono text-base font-medium text-foreground">
                      {taskCounts.open}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-muted">
                      {t("done")}
                    </p>
                    <p className="mt-1 font-mono text-base font-medium text-foreground">
                      {taskCounts.done}
                    </p>
                  </div>
                </>
              ) : null}
              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.04em] text-muted">
                <CalendarDots className="size-3.5" />
                {t("updated", { date: dateLabel(publicBoard.project.updatedAt) })}
              </div>
            </div>
          </div>
        </section>

        {showBoard ? (
          <section className="ui-panel p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-muted">
                  {t("board")}
                </p>
                <h2 className="mt-1 text-[17px] font-medium tracking-[-0.022em] text-foreground">
                  {t("heading")}
                </h2>
                <p className="mt-1 max-w-2xl text-[13px] leading-6 text-muted">
                  {t("readOnly")}
                </p>
              </div>

              <Link href="/sign-in" className="ui-button-secondary">
                {t("signIn")}
              </Link>
            </div>

            <ClientBoardTasks
              projectId={publicBoard.project.id}
              allowTaskDetail={showDescription}
              statuses={publicBoard.statuses}
              tasks={publicBoard.tasks.map((task) => ({
                ...task,
                dueDate: task.dueDate ? task.dueDate.toISOString() : null,
                statusChangedAt:
                  (task.statusChangedAt ?? task.createdAt)?.toISOString() ?? null,
              }))}
            />
          </section>
        ) : null}

        {showCommits ? (
          <section className="ui-panel p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-muted">
                  {t("updates")}
                </p>
                <h2 className="mt-1 text-[17px] font-medium tracking-[-0.022em] text-foreground">
                  {t("log")}
                </h2>
                <p className="mt-1 max-w-2xl text-[13px] leading-6 text-muted">
                  {t("logDescription")}
                </p>
              </div>
              <span className="ui-badge">
                {t("updateCount", { count: publicBoard.statusUpdates.length })}
              </span>
            </div>

            <ClientStatusUpdates updates={formattedUpdates} />
          </section>
        ) : null}
      </div>
    </main>
  );
}
