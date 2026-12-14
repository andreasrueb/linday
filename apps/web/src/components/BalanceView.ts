import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Router from "effect/ui/Router";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import {
  type BalanceCorrection,
  type BalanceDay,
  runningMsOn,
  targetMinutesOn,
  type TimeOff,
  type WorkSchedule,
} from "@linday/shared";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { BalanceData } from "@/data/Reads";
import {
  type Balance,
  balanceBefore,
  balanceWord,
  formatBalance,
  Grouping,
  type Period,
  periodsOf,
  workedTodayMinutes,
  yearsOf,
} from "@/lib/balance";
import { formatDate, formatDay } from "@/lib/format";
import { formatHours } from "@/lib/schedule";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";
import { GetNow } from "../app/clock";
import { readyBalance } from "../model/balance";
import { GetBalance, GetTimeOff, GetWorkSchedules } from "../io/schedule";
import { GetRunningTimer, ignoreRefusal, RunCommand } from "../io/tasks";
import { AppRoute } from "../app/routes";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { AlertTriangle, ChevronDown, ChevronRight } from "../ui/icons";
import { Segmented } from "../ui/Segmented";
import { BalanceChart } from "./BalanceChart";
import { BalanceStartForm } from "./BalanceStartForm";
import { ReadHistoryButton } from "./ReadHistoryButton";
import { TimeOffForm } from "./TimeOffForm";
import { Placeholder } from "../ui/Placeholder";

const localZone = DateTime.zoneMakeLocal();

const Range = Schema.Literals(["start", "year", "weeks"]);

const BalanceViewMessage = UiSchema.TaggedEnum({
  ClickedRange: { range: Range },
  ClickedGrouping: { grouping: Grouping },
  ClickedYear: { year: Schema.String },
  ClickedChangeStart: {},
  FinishedStart: {},
  ClickedOpenDay: { day: Schema.String },
  ClickedItsRight: { day: Schema.String },
  ClickedDayOff: { day: Schema.String },
  FinishedDayOff: {},
  ClickedPeriod: { key: Schema.String },
});
export type BalanceViewMessage = typeof BalanceViewMessage.Type;

const BalanceViewModel = Schema.Struct({
  /** The days the chart shows. */
  range: Range,
  /** How the table adds up the days. */
  grouping: Grouping,
  /** The year the table shows by week or month; `null` for the latest year counted. */
  year: Schema.NullOr(Schema.String),
  editingStart: Schema.Boolean,
  /** The week opened into its days. */
  open: Schema.NullOr(Schema.String),
  /** The day without time whose time off is being entered. */
  dayOff: Schema.NullOr(Schema.String),
});

const BalanceViewDef = Html.component({
  name: "BalanceView",
  props: Schema.Struct({ today: Schema.String }),
  model: BalanceViewModel,
  message: BalanceViewMessage,
  queries: {
    balance: { query: GetBalance, args: () => ({}) },
    schedules: { query: GetWorkSchedules, args: () => ({}) },
    timeOff: { query: GetTimeOff, args: () => ({}) },
    running: { query: GetRunningTimer, args: () => ({}) },
    /** The time today's running timer is counted to, in minutes. */
    now: {
      query: GetNow,
      args: ({ queries }) => {
        const running = AsyncResult.getOrElse(queries.running, () => null);
        return running === null ? undefined : { since: running.runningSinceMs, from: running.runningSinceMs + 60_000 };
      },
    },
  },
  restore: (model) => ({ ...model, editingStart: false, dayOff: null }),
});

const NO_VERSIONS: ReadonlyArray<WorkSchedule> = [];
const NO_TIME_OFF: ReadonlyArray<TimeOff> = [];

type Msg = BalanceViewMessage;

/** Today against its hours, and what it does to the balance once it is counted after midnight. */
const TodayLine = (h: Html.H<Msg>, worked: number, target: number, balance: number): View.Content<Msg, never> => {
  const hours = ["Today: ", h.b.class("tabular-nums text-foreground").children(formatHours(worked)), " of ", formatHours(target)];
  const after = h.b.class("tabular-nums text-foreground").children(formatBalance(balance + worked - target));
  if (worked < target) {
    return h.span.children(
      hours,
      " so far. Today counts after midnight: stopping now would make the balance",
      " ",
      after,
      ", finishing today's hours keeps it at",
      " ",
      formatBalance(balance),
      ".",
    );
  }
  return h.span.children(
    hours,
    worked > target ? `, ${formatHours(worked - target)} over` : ", done",
    ". After midnight the balance becomes",
    " ",
    after,
    ".",
  );
};

const CELL = "px-2 py-1.5 text-right tabular-nums";

/** A small bar from a middle line: right for over, left for short. */
const Bar = (h: Html.H<Msg>, minutes: number, max: number) => {
  const share = max === 0 ? 0 : Math.min(1, Math.abs(minutes) / max) * 50;
  return h.span
    .attr("aria-hidden", "true")
    .class(
      "relative inline-block h-2 w-12 align-middle before:absolute before:inset-y-[-1px] before:left-1/2 before:w-px before:bg-border",
    )
    .children(
      h.i
        .class(cn("absolute top-px h-1.5 rounded-sm", minutes >= 0 ? "left-1/2 bg-over" : "right-1/2 bg-short"))
        .style({ width: `${share}%` }),
    );
};

const CorrectionRow = (h: Html.H<Msg>, correction: BalanceCorrection, balanceAfter: number) =>
  h.tr
    .key(correction.id)
    .class("bg-primary/[0.04] text-[11.5px]")
    .children(
      h.td.class("px-2 py-1.5 pl-7 text-left").children(`${formatDate(correction.day)} · Correction: ${correction.note}`),
      h.td.attr("colspan", "3"),
      h.td.class(CELL).children(formatBalance(correction.minutes)),
      h.td.class(CELL).children(formatBalance(balanceAfter)),
    );

const DayRow = (h: Html.H<Msg>, day: BalanceDay, today: string, flagged: boolean) =>
  h.tr
    .key(day.day)
    .class(cn("text-[11px]", flagged ? "bg-short/[0.07]" : "bg-muted/40"))
    .children(
      h.td
        .class("px-2 py-1 pl-7 text-left")
        .children(
          formatDay(day.day, today),
          flagged && h.span.class("ml-1.5 rounded-full border border-short/30 px-1.5 text-[10px] text-short").children("no time"),
        ),
      h.td.class(cn(CELL, "py-1")).children(formatHours(day.targetMinutes)),
      h.td
        .class(cn(CELL, "py-1"))
        .children(
          day.offMinutes > 0
            ? h.span
                .class("inline-flex items-center gap-1")
                .children(
                  h.i.attr("aria-hidden", "true").class("time-off-hatch inline-block h-2 w-2.5 rounded-[2px] border"),
                  formatHours(day.offMinutes),
                )
            : h.span.class("text-muted-foreground").children("0h"),
        ),
      h.td.class(cn(CELL, "py-1")).children(formatHours(day.workedMinutes)),
      h.td.class(cn(CELL, "py-1")).children(formatBalance(day.workedMinutes - day.targetMinutes)),
      h.td.class(cn(CELL, "py-1 text-muted-foreground")).children(formatBalance(day.balanceMinutes)),
    );

const sum = (periods: ReadonlyArray<Period>, pick: (period: Period) => number) =>
  periods.reduce((total, period) => total + pick(period), 0);

/** Whether `day` lies in the period starting at `period.key`. */
const periodKeyHas = (period: Period, day: string, grouping: Grouping): boolean =>
  grouping === "week"
    ? day >= period.key && day <= addDays(period.key, 6)
    : grouping === "month"
      ? day.slice(0, 7) === period.key.slice(0, 7)
      : day.slice(0, 4) === period.key.slice(0, 4);

/**
 * The counted days as a table by week, month or year, the newest first
 * (`BalanceLedger`): what was to be worked, what was off, what was worked,
 * the difference and the balance at the end of each row. A week opens into
 * its days; corrections are rows of their own.
 */
const BalanceLedger = (
  h: Html.H<Msg>,
  options: {
    readonly balance: Balance;
    readonly grouping: Grouping;
    readonly year: string;
    readonly today: string;
    readonly open: string | null;
  },
) => {
  const { balance, grouping, year, today, open } = options;
  const flagged = new Set(balance.withoutTime.map((day) => day.day));
  const counted = (correction: BalanceCorrection) =>
    correction.day >= balance.start.firstDay && correction.day <= balance.through;
  const days = grouping === "year" ? balance.days : balance.days.filter((day) => day.day.startsWith(year));
  const periods = periodsOf(days, balance.corrections.filter(counted), grouping).reverse();
  const max = Math.max(0, ...periods.map((period) => Math.abs(period.workMinutes)));
  const startYear = balance.start.firstDay.slice(0, 4);
  const balanceAt = (day: string) => balance.days.find((counted) => counted.day === day)?.balanceMinutes ?? 0;
  const ongoing = (period: Period) => period.to === balance.through && periodKeyHas(period, today, grouping);
  const yearDone = grouping !== "year" && balance.through.slice(0, 4) > year;
  const label = grouping === "week" ? "Week" : grouping === "month" ? year : "Year";
  const head = (text: string, align: "left" | "right") => h.th.class(`px-2 py-1.5 text-${align} font-medium`).children(text);
  const fromStart = grouping === "year" || year === startYear;

  return h.table.class("w-full border-collapse text-[11.5px]").children(
    h.thead.children(
      h.tr
        .class("border-b text-[10.5px] text-muted-foreground")
        .children(
          head(label, "left"),
          head("Target", "right"),
          head("Time off", "right"),
          head("Worked", "right"),
          head("Difference", "right"),
          head("Balance", "right"),
        ),
    ),
    h.tbody.class("[&>tr]:border-b [&>tr]:border-border/60").children(
      yearDone &&
        periods.length > 0 &&
        h.tr
          .key("carried-out")
          .class("font-semibold")
          .children(
            h.td.class("px-2 py-1.5 text-left").children(`Carried into ${Number(year) + 1}`),
            h.td.class(CELL).children(formatHours(sum(periods, (period) => period.targetMinutes))),
            h.td.class(CELL).children(formatHours(sum(periods, (period) => period.offMinutes))),
            h.td.class(CELL).children(formatHours(sum(periods, (period) => period.workedMinutes))),
            h.td.class(CELL).children(formatBalance(sum(periods, (period) => period.workMinutes))),
            h.td.class(CELL).children(formatBalance(periods[0]!.balanceMinutes)),
          ),
      periods.flatMap((period) => {
        const expandable = grouping === "week";
        const isOpen = expandable && open === period.key;
        const row = h.tr
          .key(period.key)
          .class(cn(expandable && "cursor-pointer hover:bg-muted/50"))
          .attrs(expandable ? { "aria-expanded": isOpen ? "true" : "false" } : {})
          .children(
            h.td
              .class("px-2 py-1.5 text-left")
              .children(
                h.span
                  .class("inline-flex items-center gap-1")
                  .children(
                    expandable && Icon(h, isOpen ? ChevronDown : ChevronRight, "size-3 text-muted-foreground"),
                    period.label,
                    ongoing(period) &&
                      h.span.class("ml-1 rounded-full border px-1.5 text-[10px] text-muted-foreground").children("so far"),
                  ),
              ),
            h.td.class(CELL).children(formatHours(period.targetMinutes)),
            h.td
              .class(CELL)
              .children(
                period.offMinutes > 0 ? formatHours(period.offMinutes) : h.span.class("text-muted-foreground").children("0h"),
              ),
            h.td.class(CELL).children(formatHours(period.workedMinutes)),
            h.td
              .class(CELL)
              .children(
                h.span
                  .class("inline-flex items-center justify-end gap-1.5")
                  .children(formatBalance(period.workMinutes), Bar(h, period.workMinutes, max)),
              ),
            h.td.class(CELL).children(formatBalance(period.balanceMinutes)),
          );
        return [
          ...[...period.corrections].reverse().map((correction) => CorrectionRow(h, correction, balanceAt(correction.day))),
          expandable ? row.on("click", BalanceViewMessage.ClickedPeriod({ key: period.key })) : row,
          ...(isOpen
            ? period.days
                .filter((day) => day.targetMinutes > 0 || day.workedMinutes > 0)
                .map((day) => DayRow(h, day, today, flagged.has(day.day)))
            : []),
        ];
      }),
      h.tr
        .key("start")
        .class("bg-primary/[0.04] text-muted-foreground")
        .children(
          h.td
            .attr("colspan", "5")
            .class("px-2 py-1.5 text-left")
            .children(
              fromStart
                ? `Started ${formatDate(balance.start.firstDay)}${balance.start.note !== null ? ` · ${balance.start.note}` : ""}`
                : `Carried in from ${Number(year) - 1}`,
            ),
          h.td
            .class(CELL)
            .children(formatBalance(fromStart ? balance.start.openingMinutes : balanceBefore(balance, `${year}-01-01`))),
        ),
    ),
  );
};

const Warning = (h: Html.H<Msg>, rounded: string) =>
  h.div.class(cn("flex gap-2.5 border border-short/30 bg-short/[0.06] px-3 py-2.5 text-[12px]", rounded));

interface ReadyOptions {
  readonly model: typeof BalanceViewModel.Type;
  readonly today: string;
  readonly data: BalanceData;
  readonly balance: Balance;
  readonly versions: ReadonlyArray<WorkSchedule>;
  readonly timeOff: ReadonlyArray<TimeOff>;
  readonly todayWorked: number;
}

/** The balance through yesterday, large, with the target, time off, worked hours and working days counted. */
const Summary = (h: Html.H<Msg>, balance: Balance) => {
  const counted = balance.days.filter((day) => day.scheduledMinutes > 0);
  const total = (pick: (day: BalanceDay) => number) => balance.days.reduce((sum, day) => sum + pick(day), 0);
  const term = (text: string) => h.dt.class("text-muted-foreground").children(text);
  const value = (text: string) => h.dd.class("text-[12px] font-semibold tabular-nums").children(text);
  return h.div.class("flex flex-wrap items-end justify-between gap-4").children(
    h.div.children(
      h.p
        .class("mb-1.5 text-[11px] text-muted-foreground")
        .children("Balance through ", balance.days.length === 0 ? "the start" : formatDate(balance.through)),
      h.p
        .attr("aria-label", "Balance")
        .class("text-[32px] font-semibold leading-none tracking-tight tabular-nums")
        .children(
          formatBalance(balance.minutes),
          h.span
            .class("ml-1.5 text-[13px] font-medium tracking-normal text-muted-foreground")
            .children(balanceWord(balance.minutes)),
        ),
    ),
    h.dl
      .class("grid grid-cols-4 gap-x-5 gap-y-0.5 text-[11px]")
      .children(
        term("Target"),
        term("Time off"),
        term("Worked"),
        term("Working days"),
        value(formatHours(total((day) => day.targetMinutes))),
        value(formatHours(total((day) => day.offMinutes))),
        value(formatHours(total((day) => day.workedMinutes))),
        value(String(counted.length)),
      ),
  );
};

/** The working days before linday knows the time, which count as short, with ways to fill them in. */
const UnknownDaysWarning = (
  h: Html.H<Msg>,
  options: { readonly unknown: NonNullable<Balance["unknown"]>; readonly firstDay: string; readonly everhour: boolean },
) =>
  Warning(h, "rounded-lg")
    .attr("role", "alert")
    .children(
      Icon(h, AlertTriangle, "mt-0.5 size-3.5 shrink-0 text-short"),
      h.div.class("flex flex-1 flex-col gap-1.5").children(
        h.p.children(
          "Linday knows your time from ",
          h.b.children(formatDate(options.unknown.knownFrom)),
          ". The ",
          String(options.unknown.workdays),
          " working",
          " ",
          options.unknown.workdays === 1 ? "day" : "days",
          " before count as",
          " ",
          h.b.class("tabular-nums").children(formatBalance(options.unknown.minutes), " short"),
          ".",
        ),
        h.div.class("flex flex-wrap items-center gap-2").children(
          options.everhour &&
            ReadHistoryButton(h, {
              props: { from: options.firstDay, to: addDays(options.unknown.knownFrom, -1) },
            }),
          Button(h, { variant: "ghost", size: "sm", className: "h-7 px-2 text-[12px]" })
            .on("click", BalanceViewMessage.ClickedChangeStart())
            .children("Change the start"),
        ),
      ),
    );

/**
 * The first working days without time and time off, each to open or to
 * confirm; while Everhour supplies time off, time off missing there is the
 * likely cause.
 */
const DaysWithoutTimeWarning = (
  h: Html.H<Msg>,
  balance: Balance,
  today: string,
  everhourTimeOff: boolean,
  dayOff: string | null,
) =>
  Warning(h, "rounded-lg").children(
    Icon(h, AlertTriangle, "mt-0.5 size-3.5 shrink-0 text-short"),
    h.div.class("flex flex-1 flex-col gap-1.5").children(
      h.p.children(
        h.b.children(
          balance.withoutTime.length === 1 ? "1 working day has" : `${balance.withoutTime.length} working days have`,
          " ",
          "no time and no time off.",
        ),
        " ",
        everhourTimeOff ? "A holiday or sick day missing in Everhour?" : "Time not tracked, or a day off?",
      ),
      h.ul
        .attr("aria-label", "Days without time")
        .class("flex flex-col gap-1")
        .children(
          balance.withoutTime.slice(0, 3).map((day) =>
            h.li
              .key(day.day)
              .class("flex flex-wrap items-center gap-2")
              .children(
                h.span
                  .class("min-w-40")
                  .children(
                    formatDay(day.day, today),
                    " counts as",
                    " ",
                    h.b.class("tabular-nums").children(formatBalance(-day.targetMinutes)),
                  ),
                Button(h, { variant: "outline", size: "sm", className: "h-6 px-2 text-[11px]" })
                  .on("click", BalanceViewMessage.ClickedOpenDay({ day: day.day }))
                  .children("Open day"),
                // While Everhour supplies time off, it belongs there: entered here too, it would count twice.
                !everhourTimeOff &&
                  Button(h, { variant: "outline", size: "sm", className: "h-6 px-2 text-[11px]" })
                    .attr("aria-label", `Enter time off on ${formatDay(day.day, today)}`)
                    .on("click", BalanceViewMessage.ClickedDayOff({ day: day.day }))
                    .children("Day off"),
                Button(h, { variant: "outline", size: "sm", className: "h-6 px-2 text-[11px]" })
                  .on("click", BalanceViewMessage.ClickedItsRight({ day: day.day }))
                  .children("It's right"),
                dayOff === day.day &&
                  h.div.class("basis-full rounded-md border bg-background px-3 py-2").children(
                    TimeOffForm(h, {
                      props: { entry: null, day: day.day },
                      onEmit: { Done: () => BalanceViewMessage.FinishedDayOff() },
                    }),
                  ),
              ),
          ),
        ),
      balance.withoutTime.length > 3 &&
        h.p.class("text-muted-foreground").children(`And ${balance.withoutTime.length - 3} more, in the table below.`),
    ),
  );

/** The balance over the chosen range, as a chart. */
const ChartSection = (h: Html.H<Msg>, options: ReadyOptions) => {
  const { model, today, balance } = options;
  const chartDays =
    model.range === "start"
      ? balance.days
      : model.range === "year"
        ? balance.days.filter((day) => day.day.startsWith(today.slice(0, 4)))
        : balance.days.filter((day) => day.day >= addDays(today, -84));
  const legend = (mark: string, text: string) =>
    h.span.class("inline-flex items-center gap-1").children(h.i.class(mark), ` ${text}`);
  return h.section.attr("aria-label", "Balance over time").children(
    h.div.class("mb-1 flex flex-wrap items-center gap-3").children(
      h.h3.class("text-[12px] font-semibold").children("Balance over time"),
      h.span
        .class("flex items-center gap-3 text-[10.5px] text-muted-foreground")
        .children(
          legend("inline-block h-0.5 w-2.5 bg-over", "over"),
          legend("inline-block h-0.5 w-2.5 bg-short", "short"),
          legend("time-off-hatch inline-block h-2 w-3 rounded-[2px] border", "time off"),
        ),
      h.span.class("ml-auto").children(
        Segmented(h, {
          label: "Chart range",
          value: model.range,
          options: [
            ["start", "Since start"],
            ["year", "This year"],
            ["weeks", "12 weeks"],
          ],
          onChange: (range) => BalanceViewMessage.ClickedRange({ range }),
        }),
      ),
    ),
    BalanceChart(h, { props: { days: chartDays, today } }),
  );
};

/** The days added up by week, month or year, in a table that opens a period's days. */
const LedgerSection = (h: Html.H<Msg>, options: ReadyOptions) => {
  const { model, today, balance } = options;
  const years = yearsOf(balance.days);
  const year = model.year ?? years[0] ?? today.slice(0, 4);
  return h.section
    .attr("aria-label", "Balance by period")
    .class("rounded-lg border bg-card")
    .children(
      h.div.class("flex flex-wrap items-center gap-2 border-b px-3 py-2").children(
        Segmented(h, {
          label: "Group by",
          value: model.grouping,
          options: [
            ["week", "Weeks"],
            ["month", "Months"],
            ["year", "Years"],
          ],
          onChange: (grouping) => BalanceViewMessage.ClickedGrouping({ grouping }),
        }),
        model.grouping !== "year" &&
          years.length > 1 &&
          Segmented(h, {
            label: "Year",
            value: year,
            options: years.map((y) => [y, y] as const),
            onChange: (year) => BalanceViewMessage.ClickedYear({ year }),
          }),
      ),
      balance.days.length === 0
        ? h.p
            .class("px-3 py-4 text-[12px] text-muted-foreground")
            .children(
              `Nothing counted yet: the first day is ${formatDate(balance.start.firstDay)}, and a day counts once it is over.`,
            )
        : BalanceLedger(h, { balance, grouping: model.grouping, year, today, open: model.open }),
    );
};

const Ready = (h: Html.H<Msg>, options: ReadyOptions) => {
  const { model, today, data, balance, versions, timeOff, todayWorked } = options;
  const todayTarget = targetMinutesOn(versions, today, timeOff);
  return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 px-6 py-5").children(
    Summary(h, balance),
    (todayTarget > 0 || todayWorked > 0) &&
      h.p
        .class("-mt-1 flex items-center gap-2 text-[11.5px] text-muted-foreground")
        .children(
          h.span.class("size-1.5 shrink-0 rounded-full bg-primary"),
          TodayLine(h, todayWorked, todayTarget, balance.minutes),
        ),
    balance.unknown !== null &&
      UnknownDaysWarning(h, { unknown: balance.unknown, firstDay: balance.start.firstDay, everhour: data.everhour }),
    model.editingStart &&
      h.div.class("rounded-lg border bg-card p-4").children(
        BalanceStartForm(h, {
          props: { data, today, versions, timeOff, cancellable: true },
          onEmit: {
            Saved: () => BalanceViewMessage.FinishedStart(),
            Cancelled: () => BalanceViewMessage.FinishedStart(),
          },
        }),
      ),
    balance.withoutTime.length > 0 && DaysWithoutTimeWarning(h, balance, today, data.everhourTimeOff, model.dayOff),
    ChartSection(h, options),
    LedgerSection(h, options),
  );
};

const balanceViewView = BalanceViewDef.view((h, model) => {
  const { today } = h.props;
  return AsyncResult.match(h.queries.balance, {
    onInitial: () => Placeholder(h, "Loading...", { className: "h-40" }),
    onFailure: () => Placeholder(h, "The balance could not be loaded.", { error: true, className: "h-40" }),
    onSuccess: ({ value: data }) => {
      const versions = AsyncResult.getOrElse(h.queries.schedules, () => NO_VERSIONS);
      const timeOff = AsyncResult.getOrElse(h.queries.timeOff, () => NO_TIME_OFF);
      const ready = readyBalance(data, versions, timeOff, today);
      if (ready === null) {
        return h.div.class("mx-auto max-w-2xl px-6 py-8").children(
          h.h2.class("text-[14px] font-semibold").children("Start your balance"),
          h.p
            .class("mb-4 mt-1 text-[12px] text-muted-foreground")
            .children(
              "Linday adds up what you worked against your work schedule, less time off, and shows how many hours you are over or short. It needs a day to start from and what you stood at then.",
            ),
          BalanceStartForm(h, {
            props: { data, today, versions, timeOff, cancellable: false },
            onEmit: { Saved: () => undefined, Cancelled: () => undefined },
          }),
        );
      }
      const running = AsyncResult.getOrElse(h.queries.running, () => null);
      const nowMs = AsyncResult.getOrElse(h.queries.now, () => 0);
      const runningMs = runningMsOn(running?.runningSinceMs ?? null, today, nowMs, localZone);
      return Ready(h, {
        model,
        today,
        data,
        balance: ready.balance,
        versions,
        timeOff,
        todayWorked: workedTodayMinutes(data, today, runningMs),
      });
    },
  });
});

/**
 * The overtime balance in Review: the number through yesterday, today on its
 * own line, what needs a look, the balance over time and the table of weeks,
 * months or years. Without a start it asks where the balance starts.
 */
export const BalanceViewNoDeps = BalanceViewDef.make({
  init: () => ({
    range: "start" as const,
    grouping: "week" as const,
    year: null,
    editingStart: false,
    open: null,
    dayOff: null,
  }),
  update: {
    ClickedRange: ($, { range }) => $.evolve({ range }),
    ClickedGrouping: ($, { grouping }) => $.evolve({ grouping }),
    ClickedYear: ($, { year }) => $.evolve({ year }),
    ClickedChangeStart: ($) => $.evolve({ editingStart: true }),
    FinishedStart: ($) => $.evolve({ editingStart: false }),
    ClickedOpenDay: ($, { day }) =>
      $.run(Router.push(AppRoute, AppRoute.TodayOn({ params: { date: day } })).pipe(Command.asNoop)),
    ClickedItsRight: ($, { day }) =>
      $.run(RunCommand.make({ command: { _tag: "SetDayChecked", day, checked: true } }).pipe(ignoreRefusal)),
    ClickedDayOff: ($, { day }) => $.evolve({ dayOff: (open) => (open === day ? null : day) }),
    FinishedDayOff: ($) => $.evolve({ dayOff: null }),
    ClickedPeriod: ($, { key }) => $.evolve({ open: (open) => (open === key ? null : key) }),
  },
  view: balanceViewView,
});

export const BalanceView = BalanceViewNoDeps.pipe(
  Component.provide([
    GetBalance.layer,
    GetWorkSchedules.layer,
    GetTimeOff.layer,
    GetRunningTimer.layer,
    GetNow.layer,
    RunCommand.layer,
  ]),
);
