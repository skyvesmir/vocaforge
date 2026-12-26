import { type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { X } from 'lucide-react'
import { GlassBadge } from './kit/glass-badge'
import { GlassButton } from './kit/glass-button'
import {
  createConfirm, createDialogController, GlassDialog, GlassDialogClose,
  GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle,
} from './kit/glass-dialog'

type Content = {
  id: string
  title: string
  badge?: string
  html: string
  opener?: HTMLElement | null
  closeId?: string
  initialFocus?: string
  dismissible?: boolean
  bind?: (body: HTMLElement) => void
  onClose?: (reason: 'route-change' | 'dismiss') => void
}

type Entry = {
  node: ReactNode
  isOpen: () => boolean
  cancel: () => void
}

// The app may rebuild the list that opened a detail while the reader is in it.
function returnTo(opener: Element | null) {
  if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) return opener
  const search = document.getElementById('browse-q')
  if (search) return search
  const app = document.getElementById('app')
  if (app) app.tabIndex = -1
  return app
}

export function installDialogs(renderChildren: (html: string) => ReactNode) {
  // A route refresh must leave a visible dialog (and any nested dialog) intact.
  // UI SDK portals the panes and backdrops, traps focus and owns the inert stack.
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const entries = new Map<number, Entry>()
  let next = 0
  const paint = () => root.render(Array.from(entries.values(), e => e.node))
  const completed = (key: number) => (open: boolean) => {
    if (!open && entries.delete(key)) paint()
  }

  function ask(message: string, title: string, ok: string, cancel: boolean) {
    // A fatal account/storage stop replaces the app with its own reload page.
    if (!host.isConnected) return Promise.resolve(false)
    const key = ++next
    const answer = createConfirm()
    const controller = answer.controller
    const node = (
      <GlassDialog alert key={key} controller={controller} onOpenChangeComplete={completed(key)}>
        <GlassDialogContent className="vf-dialog" onKeyDown={e => e.stopPropagation()}>
          <GlassDialogTitle>{title}</GlassDialogTitle>
          <GlassDialogDescription className="min-h-0 overflow-y-auto overscroll-contain whitespace-pre-wrap wrap-anywhere leading-relaxed! opacity-100!">
            {message}
          </GlassDialogDescription>
          <GlassDialogFooter>
            {cancel && <GlassButton asChild size="lg">
              <GlassDialogClose value="cancel" className="px-3!">キャンセル</GlassDialogClose>
            </GlassButton>}
            <GlassButton asChild size="lg" material="tinted">
              <GlassDialogClose value="confirm" variant="solid" className="px-3!"
                style={{ backgroundColor: 'var(--color-brand)' }}>{ok}</GlassDialogClose>
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    )
    entries.set(key, { node, isOpen: controller.isOpen, cancel: () => controller.close() })
    // Attach the controller before asking. SDK resolves once, with false on Escape,
    // cancellation or unmount. No window.alert/confirm patch or implicit approval.
    flushSync(paint)
    return flushSync(() => answer())
  }

  function show(options: Content) {
    const { id, opener = document.activeElement, closeId, badge, initialFocus = 'content',
      dismissible = true, bind, onClose } = options
    const key = ++next
    const controller = createDialogController()
    const complete = completed(key)
    function display({ title, html }: Pick<Content, 'title' | 'html'>) {
      const node = (
        <GlassDialog key={key} defaultOpen controller={controller} dismissible={dismissible}
          onOpenChangeComplete={complete}
          onOpenChange={(open, details) => {
            if (!open) onClose?.(details.returnValue === 'route-change' ? 'route-change' : 'dismiss')
          }}>
          <GlassDialogContent id={id} className="vf-dialog" initialFocus={initialFocus}
            finalFocus={() => returnTo(opener)} onKeyDown={e => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                {badge && <GlassBadge className="mb-1">{badge}</GlassBadge>}
                <GlassDialogTitle className="vf-word wrap-anywhere text-xl! leading-snug!">{title}</GlassDialogTitle>
              </div>
              {dismissible && <GlassButton asChild size="lg">
                <GlassDialogClose id={closeId} aria-label="閉じる" className="size-11! px-0!"
                  data-karo-modal-close={id === 'vf-karo-modal' ? '' : undefined}>
                  <X aria-hidden />
                </GlassDialogClose>
              </GlassButton>}
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain wrap-anywhere -mx-2 px-2 pb-2"
              ref={body => { if (body) bind?.(body) }}>
              {renderChildren(html)}
            </div>
          </GlassDialogContent>
        </GlassDialog>
      )
      entries.set(key, {
        node, isOpen: controller.isOpen,
        cancel: () => controller.close({ returnValue: 'route-change' }),
      })
      // Existing callers may activate a link, update the study summary, or
      // navigate in the same turn. Commit the panel before returning to them.
      flushSync(paint)
    }
    display(options)
    return {
      isOpen: controller.isOpen,
      close: () => controller.close(),
      update(content: Pick<Content, 'title' | 'html'>) {
        if (controller.isOpen()) display(content)
      },
    }
  }

  const dialogs = {
    show,
    confirm: (message: string, ok = '続ける', title = '確認') => ask(message, title, ok, true),
    async alert(message: string, title = 'お知らせ') { await ask(message, title, 'OK', false) },
    active: () => Array.from(entries.values()).some(entry => entry.isOpen()),
    closeAll() {
      if (!entries.size) return
      for (const entry of Array.from(entries.values()).reverse()) {
        if (entry.isOpen()) entry.cancel()
      }
      entries.clear()
      flushSync(paint)
    },
  }
  Object.assign(window, { VFDialogs: dialogs })
  return dialogs
}
