/**
 * A share link's name, expiry date and layers, to make it or to change them.
 * A new link covers the layers shown, which the form names; an edit picks them
 * by a checkbox per layer, never none. The expiry date is required and never
 * before today, Amsterdam time, as the server holds it. The form stays open
 * when the save fails.
 */

import { useState, type FormEvent } from 'react'
import { Button, Form, FormField, FormLabel, Input } from '@/components/primitives'
import { useFormInstrumentation } from '@/hooks/use-form-instrumentation'
import type { NoteLayer } from '@/lib/notes'

interface ShareLinkValues {
  name: string
  expiry_date: string
  layer_ids: number[]
}

interface ShareLinkFormProps {
  formId: string
  /** The layers a new link covers, or the layers an edit picks from. */
  layers: NoteLayer[]
  /** Its layer_ids are the layers picked at first, when the form picks them. */
  initial: ShareLinkValues
  /** Picks the layers by a checkbox each; otherwise the link covers all of `layers`, which the form names. */
  pickLayers: boolean
  submitText: string
  onSubmit: (values: ShareLinkValues) => Promise<void>
  onCancel: () => void
}

/** A link's layers, each by its colour and name. */
export function LayerChips({ layers }: { layers: NoteLayer[] }) {
  return (
    <ul className="flex flex-wrap gap-1">
      {layers.map((layer) => (
        <li key={layer.id} className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs" data-testid="notes.link.layer">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: layer.colour }} />
          {layer.name}
        </li>
      ))}
    </ul>
  )
}

/** Today in Amsterdam, as YYYY-MM-DD: the first expiry date the server takes. */
function amsterdamToday(): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function ShareLinkForm({ formId, layers, initial, pickLayers, submitText, onSubmit, onCancel }: ShareLinkFormProps) {
  const [name, setName] = useState(initial.name)
  const [expiryDate, setExpiryDate] = useState(initial.expiry_date)
  const [layerIds, setLayerIds] = useState<ReadonlySet<number>>(new Set(initial.layer_ids))
  const [saving, setSaving] = useState(false)
  const picked = pickLayers ? layers.filter((l) => layerIds.has(l.id)) : layers
  const { trackSubmit, trackSuccess, trackError } = useFormInstrumentation({
    formId,
    isOpen: true,
    snapshotFields: () => ({ name, expiry_date: expiryDate, layer_ids: picked.map((l) => l.id) }),
  })

  const pick = (layerId: number, on: boolean) =>
    setLayerIds((prev) => {
      const next = new Set(prev)
      if (on) next.add(layerId)
      else next.delete(layerId)
      return next
    })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    trackSubmit()
    setSaving(true)
    try {
      await onSubmit({ name: name.trim(), expiry_date: expiryDate, layer_ids: picked.map((l) => l.id) })
      trackSuccess()
    } catch {
      // The query client toasts the error; the form stays open to correct it.
      trackError()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Form onSubmit={submit} className="space-y-3 rounded-md border p-3" data-testid={formId}>
      <FormField>
        <FormLabel htmlFor={`${formId}.name`}>Name</FormLabel>
        <Input id={`${formId}.name`} value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoFocus />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${formId}.expiry-date`}>Expiry date</FormLabel>
        <Input
          id={`${formId}.expiry-date`}
          type="date"
          value={expiryDate}
          onChange={(e) => setExpiryDate(e.target.value)}
          required
          min={amsterdamToday()}
        />
        <p className="text-xs text-muted-foreground">The link works all of that day, until midnight Amsterdam time.</p>
      </FormField>
      {pickLayers ? (
        <fieldset className="space-y-1" data-testid={`${formId}.layers`}>
          <legend className="text-sm font-medium">Layers</legend>
          {layers.map((layer) => (
            <label key={layer.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={layerIds.has(layer.id)} onChange={(e) => pick(layer.id, e.target.checked)} />
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: layer.colour }} />
              <span className="min-w-0 flex-1 truncate">{layer.name}</span>
            </label>
          ))}
          {picked.length === 0 && <p className="text-sm text-destructive">Pick at least one layer.</p>}
        </fieldset>
      ) : (
        <div className="space-y-1" data-testid={`${formId}.layers`}>
          <p className="text-sm font-medium">Of the layers shown</p>
          <LayerChips layers={picked} />
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" loading={saving} disabled={picked.length === 0}>
          {submitText}
        </Button>
      </div>
    </Form>
  )
}
