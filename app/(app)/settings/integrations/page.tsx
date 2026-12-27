import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { backupSignInState, isOwnSignIn, isSessionOwner, requireActiveProfile } from "@/lib/active-profile";
import { appOn } from "@/lib/app-switches";
import { microsoftEnabled, oidcSignIn } from "@/lib/auth";
import { isAdmin } from "@/lib/authz";
import { NEW_WAY_IN_SECONDS } from "@/lib/fresh-sign-in";
import { loadServices, SERVICES, type ServiceId, type ServiceSource } from "@/lib/integrations/settings";
import { prisma } from "@/lib/prisma";
import { signedInWithin } from "@/lib/session";
import { SignInAgain } from "@/components/sign-in-again";
import { backLink, btn } from "@/components/styles";
import { ServiceForm, type ServiceField } from "./service-form";

export const metadata = { title: "Integrations" };

const box = "space-y-3 rounded-lg bg-card p-4 shadow-sm ring-1 ring-border";
const muted = "text-sm text-muted-foreground";

const STATUS: Record<ServiceSource, { text: string; tone: string }> = {
  app: { text: "Set up", tone: "bg-green-100 text-green-900 dark:bg-green-500/15 dark:text-green-200" },
  server: { text: "Set on the server", tone: "bg-green-100 text-green-900 dark:bg-green-500/15 dark:text-green-200" },
  unreadable: { text: "Needs a look", tone: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" },
  none: { text: "Not set up", tone: "bg-muted text-muted-foreground" },
};

type Copy = { about: ReactNode; fields: (Omit<ServiceField, "value"> & { name: string })[]; removeQuestion: string };

const COPY: Record<ServiceId, Copy> = {
  receipts: {
    about: "Reads the prices off a photo of a receipt with your own Azure Document Intelligence. The app signs in with its Microsoft 365 registration, so there's no key to paste. Saving asks Azure first, and sends no photo.",
    fields: [{ name: "DOCINTEL_ENDPOINT", label: "Address of the Azure resource", type: "url", placeholder: "https://your-name.cognitiveservices.azure.com/" }],
    removeQuestion: "Turn receipt reading off for everyone? Prices already saved stay.",
  },
  groceryOrders: {
    about: "Puts your store's pickup orders on the matching charge in a money jar, for people who let the app read order emails. Amazon and Apple need nothing here.",
    fields: [
      { name: "GROCERY_ORDER_STORE", label: "The store's name, as its emails spell it", placeholder: "Corner Market" },
      { name: "GROCERY_ORDER_SENDER", label: "The address its order emails come from", type: "email", placeholder: "noreply@cornermarket.example" },
    ],
    removeQuestion: "Stop reading this store's order emails? Orders already read stay.",
  },
  contact: {
    about: "Who runs this install. It's sent to the US Weather Service, Open Food Facts, and the phone-alert services of Apple, Google and Mozilla, which ask for a contact.",
    fields: [{ name: "CONTACT_EMAIL", label: "Email address", type: "email", placeholder: "admin@example.com" }],
    removeQuestion: "Stop sending a contact address to outside services?",
  },
};

function Chip({ source }: { source: ServiceSource }) {
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS[source].tone}`}>{STATUS[source].text}</span>;
}

function Heading({ children, source }: { children: ReactNode; source: ServiceSource }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 className="text-base font-semibold">{children}</h2>
      <Chip source={source} />
    </div>
  );
}

/**
 * Settings → Integrations: every outside service the app uses, and where each is set up. The
 * services that used to need the server's settings file are set up here; the ones with their own
 * page or their own privacy (a money jar's bank feed) are linked, a jar only for its members.
 */
export default async function IntegrationsPage() {
  const profile = await requireActiveProfile();
  if (!isAdmin(profile)) redirect("/settings");
  const back = (
    <Link href="/settings" className={backLink}>
      ← Settings
    </Link>
  );
  if (!(await isSessionOwner(profile))) {
    return (
      <div className="max-w-3xl space-y-2 p-4 sm:p-6">
        {back}
        <h1 className="text-xl font-semibold text-foreground">Integrations</h1>
        <p className="text-muted-foreground">Switch to your own profile to manage integrations.</p>
      </div>
    );
  }

  const [services, fresh, signIn, provider, money, school, calendar, own] = await Promise.all([
    loadServices(),
    signedInWithin(NEW_WAY_IN_SECONDS),
    backupSignInState(profile),
    oidcSignIn(),
    appOn(profile.householdId, "money"),
    appOn(profile.householdId, "school"),
    appOn(profile.householdId, "calendar"),
    isOwnSignIn(profile),
  ]);
  const microsoft = microsoftEnabled();
  // Only the viewer's own jars: being an admin says nothing about anyone else's (lib/finance/access.ts).
  const jars =
    money && own
      ? await prisma.moneyJar.findMany({
          where: { householdId: profile.householdId, members: { some: { personId: profile.id } } },
          select: { id: true, name: true, emoji: true },
          orderBy: { name: "asc" },
        })
      : [];

  const elsewhere = [
    { href: "/settings/alerts", title: "Teams, email and phone alerts", about: "Who hears about store orders, and how." },
    ...(school ? [{ href: "/school/feeds", title: "School calendars", about: "A school's own calendar link." }] : []),
    ...(calendar && microsoft
      ? [
          { href: "/calendar/outlook", title: "Family calendar in Outlook", about: "Birthdays, car maintenance and more in everyone's Outlook." },
          { href: "/settings/outlook-calendars", title: "Outlook calendars in the app", about: "Copied so kids and the kitchen tablet see them." },
        ]
      : []),
  ];

  return (
    <div className="max-w-3xl space-y-6 p-4 sm:p-6">
      <div>
        {back}
        <h1 className="text-xl font-semibold text-foreground">Integrations</h1>
        <p className={`mt-1 ${muted}`}>
          The outside services the app works with. All of them are optional. What you save here is encrypted, and every admin gets a
          notice when something changes. If the server&apos;s settings file already sets one, the file wins.
        </p>
      </div>

      {!fresh && (
        <div className={`flex flex-wrap items-center gap-3 rounded-lg bg-card p-4 shadow-sm ring-1 ring-border`}>
          <p className={muted}>To change an integration, sign in again first.</p>
          <SignInAgain callbackURL="/settings/integrations" loginHint={signIn.email} dev={signIn.dev} microsoft={signIn.microsoft} passkey={signIn.passkey} oidc={signIn.oidc} />
        </div>
      )}

      <section className={box}>
        <Heading source={microsoft ? "server" : "none"}>Microsoft 365</Heading>
        <p className={muted}>
          Sign-in with Microsoft, Outlook calendars, Teams, alert email and receipt reading. It&apos;s set in the server&apos;s
          settings file; the admin guide has the steps.
        </p>
      </section>

      <section className={box}>
        <Heading source={provider ? "server" : "none"}>{provider ? `Sign-in with ${provider.name}` : "Sign-in with another provider"}</Heading>
        <p className={muted}>
          Google, Authentik or any other OpenID Connect provider. It&apos;s set in the server&apos;s settings file; the admin guide
          has the steps.
        </p>
      </section>

      {(Object.keys(COPY) as ServiceId[]).map((id) => {
        const { source, values } = services[id];
        const { about, fields, removeQuestion } = COPY[id];
        const title = SERVICES[id].label;
        const needsMicrosoft = id === "receipts" && !microsoft;
        return (
          <section key={id} className={box}>
            <Heading source={source}>{title}</Heading>
            <p className={muted}>{about}</p>
            {source === "unreadable" && (
              <p role="alert" className="text-sm text-destructive">
                What was saved can&apos;t be read since the server&apos;s encryption key changed, so this is off. Save it again.
              </p>
            )}
            {(source === "server" || (source === "app" && !fresh)) && (
              <dl className="space-y-1 text-sm">
                {fields.map((f) => (
                  <div key={f.name}>
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd className="break-all font-medium text-foreground">{values[f.name] || "Missing"}</dd>
                  </div>
                ))}
              </dl>
            )}
            {needsMicrosoft && source === "none" ? (
              <p className={muted}>It needs Microsoft 365 set up first.</p>
            ) : (
              source !== "server" &&
              fresh && (
                <ServiceForm
                  service={id}
                  title={title}
                  fields={fields.map((f) => ({ ...f, value: values[f.name] ?? "" }))}
                  saved={source !== "none"}
                  removeQuestion={removeQuestion}
                />
              )
            )}
          </section>
        );
      })}

      {money && own && (
        <section className={box}>
          <h2 className="text-base font-semibold">Banks and cards</h2>
          <p className={muted}>
            SimpleFIN and Privacy.com are connected inside each money jar, by its own members. Only the jars you&apos;re in are
            listed.
          </p>
          {jars.length ? (
            <ul className="flex flex-wrap gap-2">
              {jars.map((j) => (
                <li key={j.id}>
                  <Link href={`/finances/${j.id}/settings`} className={btn}>
                    {j.emoji ? `${j.emoji} ` : ""}
                    {j.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Link href="/finances" className={btn}>
              Make a money jar
            </Link>
          )}
        </section>
      )}

      <section className={box}>
        <h2 className="text-base font-semibold">Set up on their own pages</h2>
        <ul className="divide-y divide-border">
          {elsewhere.map((e) => (
            <li key={e.href} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{e.title}</p>
                <p className={muted}>{e.about}</p>
              </div>
              <Link href={e.href} className={btn} aria-label={`Open ${e.title}`}>
                Open
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
