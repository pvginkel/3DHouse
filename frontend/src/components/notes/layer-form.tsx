/**
 * A layer's name and colour, to make it or to change them. The form stays open
 * when the save fails, as when another layer has the name.
 */

import { useState, type FormEvent } from 'react'
import { Button, Form, FormField, FormLabel, Input } from '@/components/primitives'
import { useFormInstrumentation } from '@/hooks/use-form-instrumentation'

interface LayerValues {
  name: string
  colour: string
}

interface LayerFormProps {
  formId: string
  initial: LayerValues
  submitText: string
  onSubmit: (values: LayerValues) => Promise<void>
  onCancel: () => void
}

export function LayerForm({ formId, initial, submitText, onSubmit, onCancel }: LayerFormProps) {
  const [name, setName] = useState(initial.name)
  const [colour, setColour] = useState(initial.colour)
  const [saving, setSaving] = useState(false)
  const { trackSubmit, trackSuccess, trackError } = useFormInstrumentation({
    formId,
    isOpen: true,
    snapshotFields: () => ({ name, colour }),
  })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    trackSubmit()
    setSaving(true)
    try {
      await onSubmit({ name: name.trim(), colour })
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
      <div className="flex items-end gap-2">
        <FormField className="flex-1">
          <FormLabel htmlFor={`${formId}.name`}>Name</FormLabel>
          <Input
            id={`${formId}.name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
            autoFocus
          />
        </FormField>
        <FormField>
          <FormLabel htmlFor={`${formId}.colour`}>Colour</FormLabel>
          <input
            id={`${formId}.colour`}
            type="color"
            value={colour}
            onChange={(e) => setColour(e.target.value)}
            className="block h-10 w-12 cursor-pointer rounded-md border border-input bg-background p-1"
          />
        </FormField>
      </div>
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
