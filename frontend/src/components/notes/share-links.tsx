/**
 * The Links tab: the owner's share links. A link is made of the layers shown,
 * with a name and an expiry date, and its address shows right after, with its
 * Copy button, until the owner leaves it: never again, since the server keeps
 * its token's hash alone. Every link is listed with its name, its expiry date,
 * an expired one marked so, and its layers; it is edited in place, and deleted
 * after a confirmation.
 */

import { useEffect, useMemo, useState } from 'react'
import { Check, Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog, Input } from '@/components/primitives'
import { useConfirm } from '@/hooks/use-confirm'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import {
  useDeleteShareLinksByShareLinkId,
  useGetShareLinks,
  usePostShareLinks,
  usePutShareLinksByShareLinkId,
  type ShareLinkListResponse_bacd7f2_ShareLinkResponse,
} from '@/lib/api/generated/hooks'
import type { Layer } from '@/lib/notes'
import { useListLoadingInstrumentation } from '@/lib/test/query-instrumentation'
import { beginUiState, endUiState } from '@/lib/test/ui-state'
import { LayerChips, ShareLinkForm } from './share-link-form'

type ShareLink = ShareLinkListResponse_bacd7f2_ShareLinkResponse

/** A link just made: its name, and its address, shown this once. */
interface MadeLink {
  name: string
  address: string
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })

/** An expiry date as the list shows it: "31 Dec 2027". */
const showDate = (date: string) => dateFormat.format(new Date(`${date}T00:00:00Z`))

/** How many share links there are, for the panel's heading. */
export function LinkCount() {
  const { data } = useGetShareLinks()
  return <span className="font-normal text-muted-foreground">{data?.share_links.length}</span>
}

interface ShareLinksProps {
  /** The owner's layers, in their order. */
  layers: Layer[]
  /** The layers hidden on the page: a new link covers the others. */
  hidden: ReadonlySet<number>
}

export function ShareLinks({ layers, hidden }: ShareLinksProps) {
  const linksQuery = useGetShareLinks()
  const postLink = usePostShareLinks()
  const putLink = usePutShareLinksByShareLinkId()
  const deleteLink = useDeleteShareLinksByShareLinkId()
  const { confirm, confirmProps } = useConfirm()
  const links = useMemo(() => linksQuery.data?.share_links ?? [], [linksQuery.data])
  const [making, setMaking] = useState(false)
  const [made, setMade] = useState<MadeLink | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const shownLayers = layers.filter((l) => !hidden.has(l.id))

  useListLoadingInstrumentation({
    scope: 'notes.links',
    isLoading: linksQuery.isLoading,
    isFetching: linksQuery.isFetching,
    error: linksQuery.error,
    getReadyMetadata: () => ({ count: links.length }),
  })

  const remove = async (link: ShareLink) => {
    const confirmed = await confirm({
      title: `Delete the link “${link.name}”?`,
      description: 'Its address opens nothing from then on.',
      confirmText: 'Delete',
      destructive: true,
    })
    if (confirmed) deleteLink.mutate({ path: { share_link_id: link.id } })
  }

  return (
    <section className="space-y-2" data-testid="notes.links">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Share links</h2>
        {!making && (
          <Button
            variant="ghost"
            size="sm"
            icon={<Plus className="h-4 w-4" />}
            disabled={shownLayers.length === 0}
            onClick={() => {
              setMade(null)
              setMaking(true)
            }}
          >
            New link
          </Button>
        )}
      </div>
      {!making &&
        (layers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No layers yet: make one in the Notes tab to share it.</p>
        ) : (
          shownLayers.length === 0 && (
            <p className="text-sm text-muted-foreground" data-testid="notes.links.none-shown">
              No layer is shown: show one in the Notes tab to make a link of it.
            </p>
          )
        ))}
      {making && (
        <ShareLinkForm
          formId="notes.links.new"
          layers={shownLayers}
          initial={{ name: '', expiry_date: '', layer_ids: [] }}
          pickLayers={false}
          submitText="Make link"
          onSubmit={async (body) => {
            const { share_link, token } = await postLink.mutateAsync({ body })
            setMaking(false)
            setMade({ name: share_link.name, address: `${window.location.origin}/s/${token}` })
          }}
          onCancel={() => setMaking(false)}
        />
      )}
      {made && <MadeLinkBox made={made} onDone={() => setMade(null)} />}
      {links.length === 0 && !linksQuery.isLoading && <p className="text-sm text-muted-foreground">No links yet.</p>}
      <ul className="space-y-2" data-testid="notes.links.list">
        {links.map((link) =>
          editing === link.id ? (
            <li key={link.id}>
              <ShareLinkForm
                formId="notes.links.edit"
                layers={layers}
                initial={{ name: link.name, expiry_date: link.expiry_date, layer_ids: link.layer_ids }}
                pickLayers
                submitText="Save"
                onSubmit={async (body) => {
                  await putLink.mutateAsync({ path: { share_link_id: link.id }, body })
                  setEditing(null)
                }}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <li key={link.id} className="space-y-1 rounded-md border p-3" data-testid="notes.link" data-link-id={link.id}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="notes.link.name">
                  {link.name}
                </span>
                <Button variant="ghost" size="sm" className="w-8 px-0" onClick={() => setEditing(link.id)} aria-label={`Edit ${link.name}`}>
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" className="w-8 px-0" onClick={() => void remove(link)} aria-label={`Delete ${link.name}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <span data-testid="notes.link.expiry">
                  Expiry date <time dateTime={link.expiry_date}>{showDate(link.expiry_date)}</time>
                </span>
                {link.expired && (
                  <span className="rounded bg-destructive/10 px-1.5 py-0.5 font-medium text-destructive" data-testid="notes.link.expired">
                    Expired
                  </span>
                )}
              </p>
              {link.layer_ids.length === 0 ? (
                <p className="text-xs text-muted-foreground">No layers: the ones it had were deleted.</p>
              ) : (
                <LayerChips layers={layers.filter((l) => link.layer_ids.includes(l.id))} />
              )}
            </li>
          ),
        )}
      </ul>
      <ConfirmDialog {...confirmProps} contentProps={{ 'data-testid': 'notes.link.delete-confirm' }} />
    </section>
  )
}

/** A link just made: its address and its Copy button, with the warning that it is not shown again. */
function MadeLinkBox({ made, onDone }: { made: MadeLink; onDone: () => void }) {
  const { copyState, copy } = useCopyToClipboard()

  // In test mode a copy is a `notes.links.copy` ui_state: whether the address reached the clipboard.
  useEffect(() => {
    if (copyState !== 'idle') endUiState('notes.links.copy', { copied: copyState === 'success' })
  }, [copyState])

  return (
    <div className="space-y-2 rounded-md border border-primary p-3" data-testid="notes.links.made">
      <p className="text-sm">
        <span className="font-medium">{made.name}</span> is made. Copy its address now: it is not shown again.
      </p>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input readOnly value={made.address} aria-label="The link's address" data-testid="notes.links.made.address" onFocus={(e) => e.target.select()} />
        </div>
        <Button
          size="sm"
          variant="primary"
          icon={copyState === 'success' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          onClick={() => {
            beginUiState('notes.links.copy')
            copy(made.address)
          }}
        >
          {copyState === 'success' ? 'Copied' : copyState === 'error' ? 'Not copied' : 'Copy'}
        </Button>
      </div>
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  )
}
