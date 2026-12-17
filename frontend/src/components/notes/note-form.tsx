/**
 * A note's layer, title and text, to place it or to edit it; a new note can
 * take the current view with it. The form stays open when the save fails.
 */

import { useState, type FormEvent } from 'react'
import { Button, Form, FormField, FormLabel, Input } from '@/components/primitives'
import { useFormInstrumentation } from '@/hooks/use-form-instrumentation'
import { inputBaseClasses } from '@/styles/input'
import { cn } from '@/lib/utils'
import type { NoteLayer } from '@/lib/notes'

export interface NoteValues {
  layer_id: number
  title: string
  text: string
  /** Save the current view with the note (a new note only). */
  withView: boolean
}

interface NoteFormProps {
  formId: string
  layers: NoteLayer[]
  initial: Omit<NoteValues, 'withView'>
  /** Offers to save the current view with the note. */
  offerView: boolean
  submitText: string
  onLayerChange?: (layerId: number) => void
  onSubmit: (values: NoteValues) => Promise<void>
  onCancel: () => void
}

export function NoteForm({ formId, layers, initial, offerView, submitText, onLayerChange, onSubmit, onCancel }: NoteFormProps) {
  const [layerId, setLayerId] = useState(initial.layer_id)
  const [title, setTitle] = useState(initial.title)
  const [text, setText] = useState(initial.text)
  const [withView, setWithView] = useState(false)
  const [saving, setSaving] = useState(false)
  const { trackSubmit, trackSuccess, trackError } = useFormInstrumentation({
    formId,
    isOpen: true,
    snapshotFields: () => ({ layer_id: layerId, title, text, withView }),
  })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    trackSubmit()
    setSaving(true)
    try {
      await onSubmit({ layer_id: layerId, title: title.trim(), text, withView })
      trackSuccess()
    } catch {
      // The query client toasts the error; the form stays open to correct it.
      trackError()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Form onSubmit={submit} className="space-y-3" data-testid={formId}>
      <FormField>
        <FormLabel htmlFor={`${formId}.layer`}>Layer</FormLabel>
        <select
          id={`${formId}.layer`}
          value={layerId}
          onChange={(e) => {
            setLayerId(Number(e.target.value))
            onLayerChange?.(Number(e.target.value))
          }}
          className={inputBaseClasses}
        >
          {layers.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${formId}.title`}>Title</FormLabel>
        <Input id={`${formId}.title`} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoFocus />
      </FormField>
      <FormField>
        <FormLabel htmlFor={`${formId}.text`}>Text</FormLabel>
        <textarea
          id={`${formId}.text`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          className={cn(inputBaseClasses, 'h-auto resize-y')}
        />
      </FormField>
      {offerView && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={withView} onChange={(e) => setWithView(e.target.checked)} />
          Save the current view with it
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" loading={saving}>
          {submitText}
        </Button>
      </div>
    </Form>
  )
}
