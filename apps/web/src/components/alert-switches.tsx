"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { useT } from "@/components/lang";
import type { ActionState } from "@/components/action-form";

type FormAction = (prev: ActionState | null, formData: FormData) => Promise<ActionState>;

interface AlertSwitchesProps {
  enabled: boolean;
  ready: boolean;
  trend: boolean;
  perpsOn: boolean;
  btcOn: boolean;
  lang: string;
  setAlertsAction: FormAction;
  testAlertAction: FormAction;
  setTrendAlertsAction: FormAction;
  setPerpAlertsAction: FormAction;
  setBtcAlertsAction: FormAction;
  setAlertLanguageAction: FormAction;
}

export function AlertSwitches({ enabled, ready, trend, perpsOn, btcOn, lang, setAlertsAction, testAlertAction, setTrendAlertsAction, setPerpAlertsAction, setBtcAlertsAction, setAlertLanguageAction }: AlertSwitchesProps) {
  const t = useT();
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <ActionForm action={setAlertsAction}>
          <input type="hidden" name="on" value={enabled ? "0" : "1"} />
          <SubmitButton className={`btn ${enabled ? "" : "btn-primary"}`} disabled={!enabled && !ready}>{enabled ? t("Turn alerts OFF") : t("Turn alerts ON")}</SubmitButton>
        </ActionForm>
        <ActionForm action={testAlertAction}>
          <SubmitButton className="btn" disabled={!ready}>{t("Send a test message")}</SubmitButton>
        </ActionForm>
      </div>
      <p className="text-xs text-muted">{t("Messages go out only while something is checking: the webhook, scheduled monitoring, or the front page being open.")}</p>

      <ActionForm action={setTrendAlertsAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
        <input type="hidden" name="on" value={trend ? "0" : "1"} />
        <span className="font-medium">{trend ? t("Also message when a token starts to move: ON") : t("Also message when a token starts to move: OFF")}</span>
        <SubmitButton className="btn">{trend ? t("Turn trend alerts OFF") : t("Turn trend alerts ON")}</SubmitButton>
        <p className="w-full text-xs text-muted">{t("Needs alerts ON and the scheduler running (Queue page); without it nothing checks while the app is closed.")}</p>
      </ActionForm>

      <ActionForm action={setPerpAlertsAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
        <input type="hidden" name="on" value={perpsOn ? "0" : "1"} />
        <span className="font-medium">{perpsOn ? t("Also message when top-trader traders change a perp position: ON") : t("Also message when top-trader traders change a perp position: OFF")}</span>
        <SubmitButton className="btn">{perpsOn ? t("Turn top position alerts OFF") : t("Turn top position alerts ON")}</SubmitButton>
        <p className="w-full text-xs text-muted">{t("Needs alerts ON and the scheduler running (Queue page). See the Top position holders page.")}</p>
      </ActionForm>

      <ActionForm action={setBtcAlertsAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
        <input type="hidden" name="on" value={btcOn ? "0" : "1"} />
        <span className="font-medium">{btcOn ? t("Also message when a followed Bitcoin wallet receives or sends a big amount: ON") : t("Also message when a followed Bitcoin wallet receives or sends a big amount: OFF")}</span>
        <SubmitButton className="btn">{btcOn ? t("Turn Bitcoin alerts OFF") : t("Turn Bitcoin alerts ON")}</SubmitButton>
        <p className="w-full text-xs text-muted">{t("The smallest amount is set under Settings > Bitcoin tracking. Needs alerts ON and the scheduler running (Queue page).")}</p>
      </ActionForm>

      <ActionForm action={setAlertLanguageAction} className="flex flex-wrap items-center gap-2 text-sm">
        <span>{t("Telegram message language:")}</span>
        <SubmitButton name="lang" value="en" className={`btn ${lang === "en" ? "btn-primary" : ""}`}>English</SubmitButton>
        <SubmitButton name="lang" value="ta" className={`btn ${lang === "ta" ? "btn-primary" : ""}`}>தமிழ்</SubmitButton>
      </ActionForm>
    </>
  );
}
