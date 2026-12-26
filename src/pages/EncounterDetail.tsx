import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../lib/api'
import { K } from '../lib/query'
import { useAuth } from '../lib/auth'
import { useLang, useT } from '../i18n'
import { timeOnly, whenLong, whenShort } from '../lib/format'
import { linkFor, linkLabel } from '../lib/link'
import { PhotoGrid } from '../components/PhotoGrid'
import { EncounterEdit } from '../components/EncounterEdit'
import { CoverPicture } from '../components/CoverPicture'
import { fromRow, isPrivate, showValue, type ChangeRow } from '../lib/changes'
import { Why } from '../components/Why'
import { kidsComing } from '../lib/scope'
import { useDeferredRemove, useToast } from '../lib/toast'
import type { Encounter, Family, Invitation, Message, Relais, Souvenir, SharedCircle } from '../lib/types'
import { Icon, kindIcon } from '../components/Icon'
import { BackLink } from '../components/BackLink'
import { MessageBoard, boardNewCount, type BoardMessage } from '../components/MessageBoard'
import { Loading } from '../components/Loading'
import { Rel } from '../components/Rel'
import { Face } from '../components/Face'
import { colourOf } from '../lib/palette'
import { QueryError } from '../components/QueryError'
import { Refusal } from '../components/Refusal'

// Where on the page an action failed: the alert shows there, and only there. One family's controls carry the invitation's id.
type Area =
  | 'thanks' | 'here' | 'sendAll' | 'resendAll' | 'addFamily' | 'slots' | 'bring' | 'board' | 'postpone' | 'whyCancel' | 'confirm' | 'cancel'
  | `${'send' | 'code' | 'scope' | 'record' | 'relais'}:${string}`

// The server refuses a second email to the same family for 5 minutes (RESEND_COOLDOWN_SEC in functions/api/invitations.ts).
const RESEND_WAIT_SEC = 5 * 60

interface Detail {
  encounter: Encounter & { details: Record<string, string>; hereOpen: boolean }
  invitations: Invitation[]
  messages: Message[]
  relais: Relais[]
  souvenirs: Souvenir[]
  changes: ChangeRow[]
  bring: { id: string; label: string; claimed_label: string | null; added_by: string }[]
  slots?: { id: string; starts_at: number; yes: number }[]
}

// The host's card. Left: the plan, WHO IS COMING, and one calm line per family (share, with the rest
// under « Plus »). Right: the talk and the photos, folded. Undo instead of « are you sure ? ».
// The fold that holds everything but the plan and the families. It says (and opens itself) when a guest wrote since the board was last open here.
function PlusFold({ messages, seenKey, children }: { messages: BoardMessage[]; seenKey: string; children: ReactNode }) {
  const t = useT()
  const [fresh] = useState(() => boardNewCount(messages, seenKey, true))
  return (
    <details className="fold" open={fresh > 0}>
      <summary><span><Icon name="more" />{t.encounters.morePage}{fresh > 0 && <span className="changed" aria-live="polite" style={{ marginLeft: '0.5rem' }}>{t.board.newCount(fresh)}</span>}</span></summary>
      <div className="stack">{children}</div>
    </details>
  )
}

// Straight from the new-rencontre form: the links go out by email by themselves, a few seconds later, unless « Annuler » is tapped.
function AutoSend({ to, send }: { to: Invitation[]; send: (to: Invitation[]) => Promise<unknown> }) {
  const t = useT()
  const toast = useToast()
  const fired = useRef(false)
  useEffect(() => {
    if (fired.current) return
    fired.current = true
    toast.later(t.encounters.autoSending(to.length), () => send(to))
  }, [to, send, t, toast])
  return null
}

export function EncounterDetail() {
  const { id = '' } = useParams()
  const t = useT()
  const { lang } = useLang()
  const { me } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const inviteRm = useDeferredRemove()
  const photoRm = useDeferredRemove()
  const bringRm = useDeferredRemove()
  const msgRm = useDeferredRemove()
  const q = useQuery({ queryKey: K.encounter(id), queryFn: () => api<Detail>(`encounters?id=${id}`), refetchInterval: 30_000 })
  const fams = useQuery({ queryKey: K.families, queryFn: () => api<{ families: Family[] }>('families') })
  const shared = useQuery({ queryKey: K.sharedCircles, queryFn: () => api<{ circles: SharedCircle[] }>('shared-circles') })
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<{ photos: boolean }>('health'), staleTime: 60_000 })
  const [copied, setCopied] = useState<string | null>(null)
  const [err, setErr] = useState<{ area: Area; message: string } | null>(null)
  const [addMore, setAddMore] = useState(false)
  const [relaisFor, setRelaisFor] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [postponing, setPostponing] = useState(false)
  // Straight from « Envoyer tout de suite » on the new-rencontre form: say what went out.
  const { state, pathname, search, hash } = useLocation()
  const justSent = (state as { autoSend?: boolean; coverMissed?: 'one' | 'series' } | null) ?? null
  // The same form made the rencontre but its picture did not go up. Kept here (with its id: the page stays mounted from one
  // rencontre to the next) and taken out of the history entry, which would bring the message back on a reload.
  const [coverMissed, setCoverMissed] = useState(() => (justSent?.coverMissed ? { id, which: justSent.coverMissed } : null))
  useEffect(() => {
    if (justSent?.coverMissed) nav({ pathname, search, hash }, { replace: true, state: justSent.autoSend ? { autoSend: true } : null })
  }, [justSent, nav, pathname, search, hash])
  const [flash, setFlash] = useState<string | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: K.encounter(id) })
    void qc.invalidateQueries({ queryKey: K.encounters })
    void qc.invalidateQueries({ queryKey: K.calendar })
  }
  // Cleared when a new attempt starts, so the same failure twice is announced twice.
  const clear = () => setErr(null)
  // The server's own sentence, or ours when it never answered (the browser's « Failed to fetch » is not for a parent).
  const reason = (e: unknown) => (e instanceof ApiError ? e.message : t.common.error)
  const fail = (area: Area) => (e: Error) => setErr({ area, message: reason(e) })
  const failed = (area: Area) => err?.area === area && <Refusal err={err.message} />

  // Several controls share this one: each says where its failure shows.
  const patch = useMutation({ mutationFn: ({ body }: { area: Area; body: Record<string, unknown> }) => api('encounters', { method: 'PATCH', body: { id, ...body } }), onSuccess: refresh, onMutate: clear, onError: (x, v) => fail(v.area)(x) })
  const record = useMutation({ mutationFn: (b: { id: string; reply: 'yes' | 'maybe' | 'no' }) => api('invitations', { method: 'PATCH', body: b }), onSuccess: refresh, onMutate: clear, onError: (x, b) => fail(`record:${b.id}`)(x) })
  const reshuffle = useMutation({ mutationFn: (invId: string) => api('invitations', { method: 'PATCH', body: { id: invId, newCode: true } }), onSuccess: refresh, onMutate: clear, onError: (x, invId) => fail(`code:${invId}`)(x) })
  const send = useMutation({ mutationFn: (invId: string) => api('invitations', { method: 'POST', body: { id: invId } }), onSuccess: refresh, onMutate: clear, onError: (x, invId) => fail(`send:${invId}`)(x) })
  // One tap for several families: the same single send as « Renvoyer », one after the other. A refusal never stops the next
  // ones; the alert names who was missed. Gives back how many emails really left.
  const sendMany = useMutation({
    mutationFn: async ({ to }: { to: Invitation[]; area: Area }) => {
      const missed: { child: string; error: unknown }[] = []
      for (const i of to) {
        try {
          await api('invitations', { method: 'POST', body: { id: i.id } })
        } catch (error) {
          missed.push({ child: i.child_first_name, error })
        }
      }
      return { sent: to.length - missed.length, missed }
    },
    onSuccess: ({ missed }, v) => {
      if (missed.length > 0) setErr({ area: v.area, message: `${t.encounters.notSent(missed.length, missed.map((m) => m.child).join(', '))} ${reason(missed[0].error)}` })
      refresh()
    },
    onMutate: clear,
  })
  async function autoSend(to: Invitation[]) {
    const { sent } = await sendMany.mutateAsync({ to, area: 'sendAll' })
    if (sent === 0) return
    setFlash(t.encounters.sentNow(sent))
    setTimeout(() => setFlash(null), 6000)
  }
  const setScope = useMutation({ mutationFn: (b: { id: string; scope: 'friend' | 'family' }) => api('invitations', { method: 'PATCH', body: b }), onSuccess: refresh, onMutate: clear, onError: (x, b) => fail(`scope:${b.id}`)(x) })
  // Why it is cancelled: the word goes on the board, then (if asked) by email. The email can fail once the word is up: what was
  // posted is remembered, so trying again sends only the email.
  const posted = useRef<string | null>(null)
  const explain = useMutation({
    mutationFn: async ({ why, mail }: { why: string; mail: boolean }) => {
      const word = id + why // the page stays mounted from one rencontre to the next: the same word there is another message
      if (why && posted.current !== word) {
        await api('messages', { method: 'POST', body: { encounterId: id, text: `${t.encounters.status.cancelled} : ${why}` } })
        posted.current = word
        refresh()
      }
      return mail ? api<{ notified: number; notifiedSkipped?: number }>('encounters', { method: 'PATCH', body: { id, announce: true, ...(why ? { reason: why } : {}) } }) : null
    },
    onSuccess: (r) => {
      if (!r) return
      setFlash((r.notified ? t.edit.savedNotified(r.notified) : t.edit.nothing) + (r.notifiedSkipped ? ` ${t.common.mailCapped}` : ''))
      setTimeout(() => setFlash(null), 6000)
    },
    onMutate: clear,
    onError: fail('whyCancel'),
  })
  const message = useMutation({ mutationFn: (text: string) => api('messages', { method: 'POST', body: { encounterId: id, text } }), onSuccess: refresh, onMutate: clear, onError: fail('board') })
  const pin = useMutation({ mutationFn: (b: { id: string; pinned: boolean }) => api('messages', { method: 'PATCH', body: b }), onSuccess: refresh, onMutate: clear, onError: fail('board') })
  const relaisSave = useMutation({
    mutationFn: (body: { invitationId: string } & Record<string, unknown>) => api('relais', { method: 'POST', body }),
    onSuccess: (_r, b) => {
      setRelaisFor((now) => (now === b.invitationId ? null : now)) // never the form opened since for another family
      refresh()
    },
    onMutate: clear,
    onError: (x, b) => fail(`relais:${b.invitationId}`)(x),
  })
  // Choosing a time moves the rencontre to it (an ordinary edit, so the families see what changed) and clears the offer.
  const settle = useMutation({
    mutationFn: async (at: number) => {
      const e = q.data!.encounter
      await api('encounters', { method: 'PATCH', body: { id, startsAt: at, endsAt: e.ends_at ? at + (e.ends_at - e.starts_at) : null } })
      await api('slots', { method: 'DELETE', body: { encounter: id } })
    },
    onSuccess: refresh,
    onMutate: clear,
    onError: fail('slots'),
  })
  const dropSlot = useMutation({ mutationFn: (slot: string) => api('slots', { method: 'DELETE', body: { id: slot } }), onSuccess: refresh, onMutate: clear, onError: fail('slots') })
  const addBring = useMutation({ mutationFn: (label: string) => api('bring', { method: 'POST', body: { encounter: id, label } }), onSuccess: refresh, onMutate: clear, onError: fail('bring') })
  const thank = useMutation({
    mutationFn: (text: string) => api<{ sent: number; skipped?: number }>('thanks', { method: 'POST', body: { encounter: id, text } }),
    onSuccess: (r) => {
      setFlash(t.thanks.sent(r.sent) + (r.skipped ? ` ${t.common.mailCapped}` : ''))
      refresh()
      setTimeout(() => setFlash(null), 6000)
    },
    onMutate: clear,
    onError: fail('thanks'),
  })
  const relaisDel = useMutation({ mutationFn: (invitationId: string) => api('relais', { method: 'DELETE', body: { invitationId } }), onSuccess: refresh, onMutate: clear, onError: (x, invitationId) => fail(`relais:${invitationId}`)(x) })

  // Cancelling happens now and can be taken back; deleting waits a few seconds behind the undo bar.
  function cancel(series: boolean, prev: Encounter['status']) {
    const all = series ? { series: true } : {}
    posted.current = null // a new cancellation, a new word
    // « Annulée » only once it is: a refusal must not show both.
    patch.mutateAsync({ area: 'cancel', body: { status: 'cancelled', ...all } }).then(
      () => toast.done(series ? t.undo.cancelledSeries : t.undo.cancelled, () => patch.mutate({ area: 'cancel', body: { status: prev === 'cancelled' ? 'proposed' : prev, ...all } })),
      () => {},
    )
  }
  function deleteIt() {
    qc.setQueryData<{ encounters: Encounter[] } | undefined>(K.encounters, (d) => (d ? { ...d, encounters: d.encounters.filter((x) => x.id !== id) } : d))
    nav('/rencontres', { replace: true })
    toast.later(
      t.undo.deleted,
      async () => {
        await api('encounters', { method: 'DELETE', body: { id } })
        refresh()
      },
      () => void qc.invalidateQueries({ queryKey: K.encounters }),
    )
  }

  // The ready-to-send message: what the invitation is, who it is for, and the short link. Shared
  // with the phone's own share sheet (texto, WhatsApp…) or copied when there is none.
  const messageFor = (i: Invitation) => t.share.message({ parent: i.parent_name, host: me.displayName ?? '', friend: i.child_first_name, title: e.title, when: whenLong(e.starts_at, lang), scope: i.scope, link: linkFor(i.token) })
  async function shareMessage(i: Invitation) {
    const text = messageFor(i)
    try {
      if (navigator.share && /iPhone|Android/i.test(navigator.userAgent)) {
        await navigator.share({ text })
        return
      }
      await navigator.clipboard.writeText(text)
      setCopied('s' + i.id)
      setTimeout(() => setCopied(null), 1500)
    } catch {
      prompt(t.share.button, text)
    }
  }

  async function copy(token: string) {
    const link = linkFor(token)
    try {
      if (navigator.share && /iPhone|Android/i.test(navigator.userAgent)) {
        await navigator.share({ url: link })
        return
      }
      await navigator.clipboard.writeText(link)
      setCopied(token)
      setTimeout(() => setCopied(null), 1500)
    } catch {
      prompt(t.encounters.copy, link)
    }
  }

  function submitRelais(ev: FormEvent<HTMLFormElement>, invitationId: string) {
    ev.preventDefault()
    relaisSave.mutate({ invitationId, ...Object.fromEntries(new FormData(ev.currentTarget).entries()) })
  }

  if (q.isLoading) return <Loading />
  if (!q.data) return <QueryError error={q.error} onRetry={() => void q.refetch()} />
  const { encounter: e, relais, changes: rawChanges } = q.data
  const messages = msgRm.visible(q.data.messages)
  const invitations = inviteRm.visible(q.data.invitations)
  const souvenirs = photoRm.visible(q.data.souvenirs)
  const bring = bringRm.visible(q.data.bring ?? [])
  // One line the host reads without opening the fold: how many are taken, and what is still missing.
  const open = bring.filter((b) => !b.claimed_label)
  const bringLine = open.length === 0 ? t.bring.allTaken : `${t.bring.taken(bring.length - open.length, bring.length)} · ${t.bring.missing(open.slice(0, 2).map((b) => b.label).join(', ') + (open.length > 2 ? '…' : ''))}`
  const nowSecs = Math.floor(Date.now() / 1000)
  const canThank = e.status !== 'cancelled' && e.starts_at <= nowSecs && nowSecs - e.starts_at <= 30 * 86_400 && !e.thanked_at
  const changes = rawChanges ?? []
  const invited = new Set(invitations.map((i) => i.friend_family_id))
  // The families of my book, then the members of my shared circles that are not in it (first names only), each once.
  const fromCircles = (shared.data?.circles ?? []).flatMap((c) => c.members).filter((m) => m.familyId).map((m) => ({ id: m.familyId!, child_first_name: m.childName, parent_name: m.parentName }))
  const notYet = [...(fams.data?.families ?? []), ...fromCircles].filter((f, i, all) => !invited.has(f.id) && all.findIndex((x) => x.id === f.id) === i)
  const relaisOf = (invId: string) => relais.find((r) => r.invitation_id === invId)
  // The head-count, read from the families that said yes: one child for a friend-only invitation,
  // what the family said (or one) for a whole-family one.
  const yes = invitations.filter((i) => i.reply === 'yes')
  const totalKids = yes.reduce((n, i) => n + kidsComing(i.scope, i.kids), 0)
  const totalAdults = yes.reduce((n, i) => n + (i.adults ?? 0), 0)
  const groups: [string, Invitation[], string][] = [
    [t.roster.yes, yes, 'yes'],
    [t.roster.maybe, invitations.filter((i) => i.reply === 'maybe'), 'maybe'],
    [t.roster.no, invitations.filter((i) => i.reply === 'no'), 'no'],
    [t.roster.none, invitations.filter((i) => !i.reply), 'none'],
  ]
  const silent = invitations.filter((i) => !i.reply)
  // Who can be emailed right now: an address, mail wired, no « ne plus recevoir », no bounce.
  const canMail = (i: Invitation) => !!me.mail && (!!i.email || !!i.via_circle) && !i.email_bounced_at && !i.mail_stopped_at
  const unsentMail = invitations.filter((i) => !i.reply && !i.sent_at && canMail(i))
  const silentWithMail = invitations.filter((i) => !i.reply && !!i.sent_at && canMail(i))
  // Not the ones emailed minutes ago: the server would refuse them. Counted from the last read, which also redraws the button every 30 s.
  const canResend = silentWithMail.filter((i) => i.sent_at! < Math.floor(q.dataUpdatedAt / 1000) - RESEND_WAIT_SEC)
  const anyEmail = invitations.some(canMail)
  const who = (i: Invitation) => `${i.child_first_name} (${i.parent_name})`

  return (
    <>
      <BackLink to="/rencontres">{t.encounters.back}</BackLink>
      <div style={{ marginTop: '0.5rem' }}>
        <CoverPicture mode="show" encounterId={e.id} cover={e.cover ?? null} enabled={false} onChanged={refresh} />
      </div>
      <div className="row">
        <h1>{e.title}</h1>
        {e.series_id && <span className="chip">{t.encounters.seriesChip}</span>}
      </div>
      <ul className="meta">
        <li><Icon name={kindIcon(e.kind)} />{t.encounters.kind[e.kind]} {e.status !== 'proposed' && <span className={`chip chip--${e.status}`}>{t.encounters.status[e.status]}</span>}</li>
        {e.co_child_name && <li><Icon name="smile" />{t.encounters.withChild(e.co_child_name)}</li>}
        <li><Icon name="clock" />{whenLong(e.starts_at, lang)}{e.ends_at ? ` → ${timeOnly(e.ends_at, lang)}` : ''}<Rel at={e.starts_at} /></li>
        {e.place && <li><Icon name="pin" />{e.place}{e.map_url && <>{' '}· <a href={e.map_url} target="_blank" rel="noopener noreferrer">{t.reply.openMap}</a></>}</li>}
      </ul>
      {e.note && <p>{e.note}</p>}
      {e.details.planB && <p className="muted"><Icon name="umbrella" />{t.encounters.planB} : {e.details.planB}</p>}
      {e.details.gift && <p className="muted">{t.kinds.birthday.giftIs} : {e.details.gift}</p>}
      {/* Where this rencontre stands, in one line: the next thing to do, never a list of everything. */}
      {!editing && e.status !== 'cancelled' && e.starts_at > nowSecs && (
        <p className="muted" role="status" style={{ margin: '0 0 0.5rem' }}>
          <Icon name="check" />
          {invitations.length === 0 ? t.step.invite : unsentMail.length > 0 ? t.step.send(unsentMail.length) : silent.length > 0 ? t.step.wait(silent.length) : t.step.ready}
        </p>
      )}
      {justSent?.autoSend && unsentMail.length > 0 && !editing && <AutoSend to={unsentMail} send={autoSend} />}
      {/* In a series this page's own picture may be there while another date misses it. */}
      {coverMissed?.id === id && (coverMissed.which === 'series' || !e.cover) && <Refusal err={coverMissed.which === 'series' ? t.cover.missedSeries : t.cover.missed} />}
      {flash && <div className="notice">{flash}</div>}
      {editing ? (
        <EncounterEdit
          e={e}
          gift={e.details.gift ?? null}
          planB={e.details.planB ?? null}
          canNotify={!!me.mail && invitations.some((i) => (i.email || i.via_circle) && i.reply !== 'no')}
          onClose={() => setEditing(false)}
          onSaved={(r) => {
            setEditing(false)
            setFlash((r.changed === 0 ? t.edit.nothing : r.notified ? t.edit.savedNotified(r.notified) : t.edit.saved) + (r.notifiedSkipped ? ` ${t.common.mailCapped}` : ''))
            refresh()
            setTimeout(() => setFlash(null), 6000)
          }}
        />
      ) : (
        <p className="cluster" style={{ margin: '0 0 0.75rem' }}>
          {e.status !== 'cancelled' && <button className="btn btn--small" onClick={() => setEditing(true)}><Icon name="edit" />{t.edit.button}</button>}
        </p>
      )}

      {canThank && yes.length > 0 && (
        <form
          className="card"
          onSubmit={(ev) => {
            ev.preventDefault()
            thank.mutate(String(new FormData(ev.currentTarget).get('text') ?? ''))
          }}
        >
          <h3><Icon name="heart" />{t.thanks.title}</h3>
          <p className="muted small">{t.thanks.hint}</p>
          <textarea className="input" name="text" maxLength={500} defaultValue={t.thanks.default} aria-label={t.thanks.title} />
          <button className="btn btn--primary" style={{ marginTop: '0.5rem' }} disabled={thank.isPending}>{t.thanks.send}</button>
          {failed('thanks')}
        </form>
      )}
      {e.thanked_at && <p className="muted small">{t.thanks.done}</p>}

      <div className="cols">
        <div>
          {e.kind === 'park' && e.status !== 'cancelled' && (e.here_at || e.hereOpen) && (
            <div className="card row">
              <span>{e.here_at ? <strong>{t.kinds.park.hereSince(timeOnly(e.here_at, lang))}</strong> : <span className="muted">{t.kinds.park.hint}</span>}</span>
              <button className={`btn ${e.here_at ? '' : 'btn--primary'}`} disabled={patch.isPending} onClick={() => patch.mutate({ area: 'here', body: { here: !e.here_at } })}>{e.here_at ? t.kinds.park.gone : t.kinds.park.here}</button>
            </div>
          )}
          {failed('here')}

          {/* Until someone answers, « Les invitations » below already says « Sans réponse » for each family: no second list. */}
          {(invitations.length === 0 || invitations.some((i) => i.reply)) && <details className="fold" aria-label={t.roster.title}>
            <summary><span><Icon name="users" />{t.roster.title}</span></summary>
            <div>
            <p className="muted small" style={{ margin: '0 0 0.5rem' }}>{e.show_guests === false ? null : t.roster.public}</p>
            {invitations.length === 0 && <p className="muted small" style={{ margin: 0 }}>{t.roster.empty}</p>}
            {groups.filter(([, list]) => list.length > 0).map(([label, list, kind]) => (
              <div key={kind} className="roster__row" data-roster={kind}>
                <strong>{label} ({list.length})</strong>
                <span className="roster__names">{list.map(who).join(', ')}</span>
              </div>
            ))}
            {yes.length > 0 && <p className="muted small" style={{ margin: '0.5rem 0 0' }}>{t.kinds.birthday.summary(totalKids, totalAdults)}</p>}
            </div>
          </details>}

          <div className="card">
            <h3><Icon name="share" />{t.encounters.links}</h3>
            {invitations.length > 0 && (
              <p className="muted small" style={{ margin: '0 0 0.75rem' }}>
                {[
                  (['yes', 'maybe', 'no'] as const).map((k) => ({ k, n: invitations.filter((i) => i.reply === k).length })).filter((x) => x.n > 0).map((x) => `${t.encounters.reply[x.k]} ${x.n}`).join(' · '),
                  silent.length > 0 ? t.encounters.missing(silent.map((i) => i.child_first_name).join(', ')) : t.encounters.allAnswered,
                ].filter(Boolean).join(' · ')}
              </p>
            )}
            {unsentMail.length > 0 && <p style={{ margin: '0 0 0.75rem' }}><button className="btn btn--primary" disabled={sendMany.isPending} onClick={() => sendMany.mutate({ to: unsentMail, area: 'sendAll' })}><Icon name="mail" />{t.encounters.sendAll(unsentMail.length)}</button></p>}
            {failed('sendAll')}
            {invitations.map((i) => (
              <details key={i.id} className="linkrow friend">
                <summary>
                  <Face name={i.child_first_name} colour={colourOf(i.child_first_name)} size="md" />
                  <span className="friend__who" style={{ flex: 1 }}>
                    <strong>{i.child_first_name}{i.email_bounced_at && <span className="chip chip--cancelled" style={{ marginLeft: '0.5rem' }}>{t.families.bounced}</span>}{i.mail_stopped_at && <span className="chip" style={{ marginLeft: '0.5rem' }}>{t.families.stopped}</span>}</strong>
                    <span className="muted small">{[i.parent_name, i.sent_at && !i.reply ? t.encounters.sentChip : null].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className={`chip ${i.reply ? `chip--${i.reply}` : ''}`}>{i.reply ? t.encounters.reply[i.reply] : t.encounters.reply.none}</span>
                </summary>
                <div className="stack" style={{ marginTop: '0.5rem' }}>
                  {(i.reply_note || i.allergies || i.reply === 'yes') && (
                    <p className="small" style={{ margin: 0 }}>
                      {[i.reply_note && `« ${i.reply_note} »`, i.allergies && `${t.families.allergies} : ${i.allergies}`, i.reply === 'yes' && t.kinds.birthday.theyCome(kidsComing(i.scope, i.kids), i.adults ?? 0)].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <div className="cluster">
                    {!i.reply && (canMail(i)
                      ? <button className={`btn btn--small ${i.sent_at ? '' : 'btn--primary'}`} disabled={send.isPending} onClick={() => send.mutate(i.id)}><Icon name="mail" />{i.sent_at ? t.encounters.resend : t.encounters.send}</button>
                      : <button className="btn btn--small btn--primary" onClick={() => void shareMessage(i)}><Icon name="share" />{copied === 's' + i.id ? t.encounters.copied : t.encounters.byText}</button>)}
                    {failed(`send:${i.id}`)}
                    <details className="more">
                      <summary>{t.form.more}</summary>
                      <div className="stack">
                        {canMail(i) && !i.reply && <div><button className="btn btn--small" onClick={() => void shareMessage(i)}><Icon name="share" />{copied === 's' + i.id ? t.encounters.copied : t.encounters.byText}</button></div>}
                        <div>
                          <p className="muted small" style={{ margin: '0 0 0.25rem' }}>{t.share.preview}</p>
                          <blockquote className="msgpreview">{messageFor(i)}</blockquote>
                        </div>
                        <div>
                          <p className="muted small" style={{ margin: '0 0 0.25rem' }}>{t.encounters.theLink}</p>
                          <div className="paper" title={t.encounters.paperHint}>{linkLabel(i.token)}</div>
                          <div className="cluster">
                            <button className="btn btn--small" onClick={() => void copy(i.token)}>{copied === i.token ? t.encounters.copied : t.encounters.copy}</button>
                            {!i.reply && !i.sent_at && <button className="btn btn--small" disabled={reshuffle.isPending} onClick={() => reshuffle.mutate(i.id)}>{t.encounters.reshuffle}</button>}
                          </div>
                          {failed(`code:${i.id}`)}
                        </div>
                        <div>
                          <p className="muted small" style={{ margin: '0 0 0.25rem' }}>{t.scope.label}</p>
                          <div className="seg" role="group" aria-label={t.scope.label}>
                            {(['family', 'friend'] as const).map((s) => (
                              <button key={s} type="button" className={`btn btn--small ${i.scope === s ? 'btn--on' : ''}`} aria-pressed={i.scope === s} onClick={() => i.scope !== s && setScope.mutate({ id: i.id, scope: s })}>{s === 'friend' ? t.scope.chipFriend(i.child_first_name) : t.scope.chipFamily}</button>
                            ))}
                          </div>
                          {failed(`scope:${i.id}`)}
                        </div>
                        <div>
                          <p className="muted small" style={{ margin: '0 0 0.25rem' }}>{t.record.label}</p>
                          <div className="seg" role="group" aria-label={t.record.label}>
                            {(['yes', 'maybe', 'no'] as const).map((r) => (
                              <button key={r} type="button" className={`btn btn--small ${i.reply === r ? 'btn--on' : ''}`} aria-pressed={i.reply === r} disabled={record.isPending} onClick={() => record.mutate({ id: i.id, reply: r })}>{t.encounters.reply[r]}</button>
                            ))}
                          </div>
                          {failed(`record:${i.id}`)}
                        </div>
                        <div className="cluster">
                          {e.kind === 'home' && <button className="btn btn--small" onClick={() => setRelaisFor(relaisFor === i.id ? null : i.id)}>{relaisOf(i.id) ? t.kinds.relais.edit : t.kinds.relais.write}</button>}
                          <button
                            className="btn btn--small btn--danger"
                            onClick={() => inviteRm.remove(i.id, t.undo.removed, async () => { await api('invitations', { method: 'DELETE', body: { id: i.id } }); refresh() })}
                          >
                            {t.encounters.withdraw}
                          </button>
                        </div>
                      </div>
                    </details>
                  </div>
                  {relaisFor === i.id && (
                    <form className="card" onSubmit={(ev) => submitRelais(ev, i.id)}>
                      <p className="muted small">{t.kinds.relais.hint}</p>
                      <Why k="relais" />
                      <label className="field"><span><Icon name="moon" />{t.kinds.relais.nap}</span><input className="input" name="nap" maxLength={120} defaultValue={relaisOf(i.id)?.nap ?? ''} placeholder={t.kinds.relais.napPlaceholder} /></label>
                      <label className="field"><span><Icon name="bag" />{t.kinds.relais.ate}</span><input className="input" name="ate" maxLength={160} defaultValue={relaisOf(i.id)?.ate ?? ''} placeholder={t.kinds.relais.atePlaceholder} /></label>
                      <label className="field"><span><Icon name="smile" />{t.kinds.relais.mood}</span><input className="input" name="mood" maxLength={60} defaultValue={relaisOf(i.id)?.mood ?? ''} placeholder={t.kinds.relais.moodPlaceholder} /></label>
                      <label className="field"><span><Icon name="note" />{t.kinds.relais.note}</span><input className="input" name="note" maxLength={400} defaultValue={relaisOf(i.id)?.note ?? ''} /></label>
                      <div className="cluster">
                        <button className="btn btn--primary" disabled={relaisSave.isPending}>{t.kinds.relais.send}</button>
                        {relaisOf(i.id) && <button type="button" className="btn btn--danger" onClick={() => relaisDel.mutate(i.id)}>{t.kinds.relais.remove}</button>}
                      </div>
                    </form>
                  )}
                  {failed(`relais:${i.id}`)}
                </div>
              </details>
            ))}
            {silentWithMail.length > 1 && canResend.length > 0 && <p style={{ margin: '0.75rem 0 0' }}><button className="btn" disabled={sendMany.isPending} onClick={() => sendMany.mutate({ to: canResend, area: 'resendAll' })}><Icon name="mail" />{t.encounters.resendAll(canResend.length)}</button></p>}
            {failed('resendAll')}
            {invitations.length > 0 && silent.length > 0 && (
              <details className="more" open={!anyEmail} style={{ marginTop: '0.75rem' }}>
                <summary>{t.encounters.howTitle}</summary>
                <ul className="small" style={{ margin: '0.5rem 0', paddingLeft: '1rem' }}>
                  <li>{t.encounters.howMail}</li>
                  <li>{t.encounters.howText}</li>
                  <li>{t.encounters.howPaper}</li>
                </ul>
                <Link to={`/rencontres/${e.id}/cartes`} className="btn btn--small"><Icon name="note" />{t.cards.title}</Link>
              </details>
            )}
            {notYet.length > 0 && (addMore ? (
              <div className="stack" style={{ marginTop: '0.75rem' }}>
                {notYet.map((f) => (
                  <button key={f.id} className="btn" onClick={() => { patch.mutate({ area: 'addFamily', body: { invite: [f.id] } }); setAddMore(false) }}>{f.child_first_name} · {f.parent_name}</button>
                ))}
              </div>
            ) : (
              <button className="btn" style={{ marginTop: '0.75rem' }} onClick={() => setAddMore(true)}>{t.encounters.addFamily}</button>
            ))}
            {failed('addFamily')}
          </div>
        </div>

        <div>
          {(q.data.slots ?? []).length > 1 && (
            <section className="card" aria-label={t.slots.title2}>
              <h2><Icon name="calendar" />{t.slots.title2}</h2>
              {q.data.slots!.map((s) => (
                <div key={s.id} className="row linkrow">
                  <span>{whenLong(s.starts_at, lang)} <span className="muted small">· {t.slots.yes(s.yes)}</span></span>
                  <span className="cluster">
                    <button className="btn btn--small btn--primary" disabled={settle.isPending} onClick={() => settle.mutate(s.starts_at)}>{t.slots.choose}</button>
                    <button className="btn btn--small btn--danger" disabled={dropSlot.isPending} onClick={() => dropSlot.mutate(s.id)}>{t.slots.remove}</button>
                  </span>
                </div>
              ))}
              {failed('slots')}
            </section>
          )}
          {/* Everything that is not the plan or the families: one fold, so the page is the rencontre and who is coming. */}
          <PlusFold messages={messages} seenKey={`h-${id}`}>
              <details className="fold">
                <summary><span><Icon name="bag" />{t.bring.title}{bring.length > 0 ? ` (${bringLine})` : ''}</span></summary>
                <div>
                  <p className="muted small">{t.bring.hint}</p>
                  {bring.map((b) => (
                    <div key={b.id} className="row linkrow">
                      <span>{b.label} <span className="muted small">· {b.claimed_label ? t.bring.byName(b.claimed_label) : t.bring.nobody}</span></span>
                      <button className="btn btn--small btn--danger" onClick={() => bringRm.remove(b.id, t.undo.removed, async () => { await api('bring', { method: 'DELETE', body: { id: b.id } }); refresh() })}>{t.bring.remove}</button>
                    </div>
                  ))}
                  <form
                    className="cluster"
                    style={{ marginTop: '0.5rem' }}
                    onSubmit={(ev) => {
                      ev.preventDefault()
                      const f = ev.currentTarget
                      const label = String(new FormData(f).get('label') ?? '').trim()
                      if (!label) return f.reset()
                      // Emptied only once the server has it, and only if nothing else was typed since.
                      addBring.mutate(label, { onSuccess: () => { if (String(new FormData(f).get('label') ?? '').trim() === label) f.reset() } })
                    }}
                  >
                    <input className="input" name="label" maxLength={60} placeholder={t.bring.placeholder} aria-label={t.bring.title} style={{ flex: '1 1 10rem' }} />
                    <button className="btn" disabled={addBring.isPending}>{t.bring.add}</button>
                  </form>
                  {failed('bring')}
                </div>
              </details>
              {/* The day's photos: offered once the day has started (or when there already are some), not as an empty fold for days before. */}
              {((health.data?.photos && e.starts_at <= nowSecs) || souvenirs.length > 0) && (
                <details className="fold">
                  <summary><span><Icon name="camera" />{t.souvenirs.title}{souvenirs.length > 0 ? ` (${souvenirs.length})` : ''}</span></summary>
                  <div>
                    <p className="muted small">{t.souvenirs.hint}</p>
                    <Why k="photos" />
                    <PhotoGrid
                      items={souvenirs}
                      src={(pid) => `/api/souvenirs/${pid}`}
                      enabled={!!health.data?.photos && e.status !== 'cancelled'}
                      onUpload={async (blob) => {
                        await api(`souvenirs?encounter=${id}`, { method: 'POST', body: blob })
                        refresh()
                      }}
                      onDelete={(pid) => photoRm.remove(pid, t.undo.removed, async () => { await api('souvenirs', { method: 'DELETE', body: { id: pid } }); refresh() })}
                    />
                  </div>
                </details>
              )}

              <MessageBoard
                messages={messages}
                canPost
                posting={message.isPending}
                err={err?.area === 'board' ? err.message : null}
                isHost
                seenKey={`h-${id}`}
                onPost={(text) => message.mutateAsync(text)}
                onPin={(m, pinned) => pin.mutate({ id: m.id, pinned })}
                onDelete={(m) => msgRm.remove(m.id, t.undo.removed, async () => { await api('messages', { method: 'DELETE', body: { id: m.id } }); refresh() })}
              />

              {changes.length > 0 && (
                <details className="fold">
                  <summary><span><Icon name="history" />{t.edit.history}</span></summary>
                  <div>
                    <ul className="small" style={{ margin: 0 }}>
                      {changes.map((c, n) => {
                        const d = fromRow(c)
                        return (
                          <li key={n}>
                            <span className="muted">{whenShort(c.created_at, lang)} · {t.edit.fields[c.field]} :</span>{' '}
                            {isPrivate(c.field) ? t.edit.hidden[c.field] : <><s>{showValue(c.field, d.from, lang, t.edit.status, t.edit.empty)}</s> → {showValue(c.field, d.to, lang, t.edit.status, t.edit.empty)}</>}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                </details>
              )}
          </PlusFold>
        </div>
      </div>

      {postponing && e.status !== 'cancelled' && e.status !== 'postponed' && (
        <form
          className="card"
          onSubmit={(ev) => {
            ev.preventDefault()
            const f = new FormData(ev.currentTarget)
            const reason = String(f.get('why') ?? '').trim()
            patch.mutate(
              { area: 'postpone', body: { status: 'postponed', ...(reason ? { reason } : {}), ...(f.get('series') === 'on' ? { series: true } : {}), notify: f.get('notify') === 'on' } },
              { onSuccess: () => setPostponing(false) },
            )
          }}
        >
          <h3><Icon name="umbrella" />{t.encounters.postpone}</h3>
          <p className="muted small">{t.encounters.postponeHint}</p>
          <label className="field"><span>{t.encounters.postponeWhy}</span><input className="input" name="why" maxLength={200} placeholder={t.encounters.postponePlaceholder} /></label>
          {e.series_id && <label className="check"><input type="checkbox" name="series" /><span>{t.encounters.postponeSeries}</span></label>}
          {!!me.mail && invitations.some((i) => (i.email || i.via_circle) && i.reply !== 'no') && <label className="check"><input type="checkbox" name="notify" defaultChecked /><span>{t.edit.notify}</span></label>}
          <div className="cluster">
            <button className="btn btn--primary" disabled={patch.isPending}>{t.encounters.postpone}</button>
            <button type="button" className="btn" onClick={() => setPostponing(false)}>{t.edit.cancel}</button>
          </div>
        </form>
      )}
      {failed('postpone')}
      {e.status === 'postponed' && <div className="notice" role="status">{t.encounters.postponedHost}</div>}
      {e.status === 'cancelled' && (
        <form
          className="card"
          onSubmit={(ev) => {
            ev.preventDefault()
            const f = ev.currentTarget
            const read = () => ({ why: String(new FormData(f).get('why') ?? '').trim(), mail: new FormData(f).get('notify') === 'on' })
            const asked = read()
            if (!asked.why && !asked.mail) return
            // Emptied only once all of it went through, and only if nothing was changed since.
            explain.mutate(asked, {
              onSuccess: () => {
                const now = read()
                if (now.why !== asked.why || now.mail !== asked.mail) return
                f.reset()
                posted.current = null
              },
            })
          }}
        >
          <h3><Icon name="message" />{t.encounters.whyCancel}</h3>
          <p className="muted small">{t.encounters.whyCancelHint}</p>
          <label className="field"><span className="sr-only">{t.encounters.whyCancel}</span><input className="input" name="why" maxLength={200} placeholder={t.encounters.whyCancelPlaceholder} /></label>
          {!!me.mail && invitations.some((i) => (i.email || i.via_circle) && i.reply !== 'no') && <label className="check"><input type="checkbox" name="notify" /><span>{t.edit.notify}</span></label>}
          <button className="btn btn--primary" disabled={explain.isPending}>{t.board.send}</button>
          {failed('whyCancel')}
        </form>
      )}
      <div className="endactions">
        {e.status === 'proposed' && <button className="btn btn--primary btn--big" onClick={() => patch.mutate({ area: 'confirm', body: { status: 'confirmed' } })}><Icon name="check" />{t.encounters.confirm}</button>}
        {failed('confirm')}
        <details className="more">
          <summary>{t.encounters.moreOptions}</summary>
          <CoverPicture mode="controls" encounterId={e.id} cover={e.cover ?? null} enabled={!!health.data?.photos && e.status !== 'cancelled'} onChanged={() => { setCoverMissed(null); refresh() }} />
          <div className="cluster" style={{ marginTop: '0.5rem' }}>
            <Link to={`/rencontres/nouvelle?from=${e.id}`} className="btn"><Icon name="repeat" />{t.form.again}</Link>
            {e.status !== 'cancelled' && e.status !== 'postponed' && <button className="btn" onClick={() => setPostponing(true)}><Icon name="umbrella" />{t.encounters.postpone}</button>}
            {e.status !== 'cancelled' && <button className="btn btn--danger" onClick={() => cancel(false, e.status)}>{t.encounters.cancel}</button>}
            {e.series_id && e.status !== 'cancelled' && <button className="btn btn--danger" onClick={() => cancel(true, e.status)}>{t.encounters.cancelSeries}</button>}
            <button className="btn btn--danger" onClick={deleteIt}><Icon name="trash" />{t.encounters.delete}</button>
          </div>
          {failed('cancel')}
        </details>
      </div>
    </>
  )
}
