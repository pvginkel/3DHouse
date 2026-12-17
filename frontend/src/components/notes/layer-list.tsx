/**
 * The owner's layers, in their order: each shown or hidden, renamed and
 * recoloured, and deleted with its notes after a confirmation that says how
 * many notes and photos go with it. A new layer goes last.
 */

import { useState, type ReactNode } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog } from '@/components/primitives'
import { useConfirm } from '@/hooks/use-confirm'
import { useDeleteLayersByLayerId, usePostLayers, usePutLayersByLayerId } from '@/lib/api/generated/hooks'
import { count, type Layer, type NoteLayer } from '@/lib/notes'
import { LayerForm } from './layer-form'

/** The colours a new layer is offered, the first one no layer has yet. */
const PALETTE = ['#d64545', '#2f80ed', '#27ae60', '#f2994a', '#9b51e0', '#00a3a3', '#e056a0', '#8d6e63']

interface LayerRowProps {
  layer: NoteLayer
  shown: boolean
  onShow: (layerId: number, shown: boolean) => void
  /** What the row holds after the layer's name. */
  children?: ReactNode
}

/** A layer's row: shown or hidden by its checkbox, its colour and its name. A share link's page lists its layers in these too. */
export function LayerRow({ layer, shown, onShow, children }: LayerRowProps) {
  return (
    <li className="flex items-center gap-2 text-sm" data-testid="notes.layer" data-layer-id={layer.id}>
      <input
        type="checkbox"
        checked={shown}
        onChange={(e) => onShow(layer.id, e.target.checked)}
        aria-label={`Show ${layer.name}`}
      />
      <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: layer.colour }} data-testid="notes.layer.colour" />
      <span className="min-w-0 flex-1 truncate" data-testid="notes.layer.name">
        {layer.name}
      </span>
      {children}
    </li>
  )
}

interface LayerListProps {
  layers: Layer[]
  hidden: ReadonlySet<number>
  onShow: (layerId: number, shown: boolean) => void
}

export function LayerList({ layers, hidden, onShow }: LayerListProps) {
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const postLayer = usePostLayers()
  const putLayer = usePutLayersByLayerId()
  const deleteLayer = useDeleteLayersByLayerId()
  const { confirm, confirmProps } = useConfirm()

  const remove = async (layer: Layer) => {
    const confirmed = await confirm({
      title: `Delete the layer “${layer.name}”?`,
      description:
        layer.note_count === 0
          ? 'It holds no notes.'
          : `Its ${count(layer.note_count, 'note')} and ${count(layer.photo_count, 'photo')} are deleted with it.`,
      confirmText: 'Delete',
      destructive: true,
    })
    if (confirmed) deleteLayer.mutate({ path: { layer_id: layer.id } })
  }

  const used = new Set(layers.map((l) => l.colour))
  return (
    <section className="space-y-2" data-testid="notes.layers">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Layers</h2>
        {!adding && (
          <Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
            New layer
          </Button>
        )}
      </div>
      {layers.length === 0 && !adding && <p className="text-sm text-muted-foreground">No layers yet: make one to place notes in.</p>}
      <ul className="space-y-1">
        {layers.map((layer) =>
          editing === layer.id ? (
            <li key={layer.id}>
              <LayerForm
                formId="notes.layer.edit"
                initial={{ name: layer.name, colour: layer.colour }}
                submitText="Save"
                onSubmit={async (body) => {
                  await putLayer.mutateAsync({ path: { layer_id: layer.id }, body })
                  setEditing(null)
                }}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <LayerRow key={layer.id} layer={layer} shown={!hidden.has(layer.id)} onShow={onShow}>
              <span className="text-xs text-muted-foreground">{layer.note_count}</span>
              <Button variant="ghost" size="sm" className="w-8 px-0" onClick={() => setEditing(layer.id)} aria-label={`Edit ${layer.name}`}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="sm" className="w-8 px-0" onClick={() => void remove(layer)} aria-label={`Delete ${layer.name}`}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </LayerRow>
          ),
        )}
      </ul>
      {adding && (
        <LayerForm
          formId="notes.layer.new"
          initial={{ name: '', colour: PALETTE.find((c) => !used.has(c)) ?? PALETTE[0] }}
          submitText="Make layer"
          onSubmit={async (body) => {
            await postLayer.mutateAsync({ body })
            setAdding(false)
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      <ConfirmDialog {...confirmProps} contentProps={{ 'data-testid': 'notes.layer.delete-confirm' }} />
    </section>
  )
}
