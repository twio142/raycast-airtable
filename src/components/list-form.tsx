import type { LinkList } from '../lib/airtable';
import { Action, ActionPanel, Form, Icon, useNavigation } from '@raycast/api';
import { useState } from 'react';
import { saveList } from '../lib/mutations';

interface Values {
  name: string
  note: string
}

/** Edit a list (`list` given) or create one. */
export function ListForm({ list }: { list?: LinkList }) {
  const { pop } = useNavigation();
  const [nameError, setNameError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  const submit = async (values: Values) => {
    if (submitting)
      return;
    const name = (values.name ?? '').trim();
    if (!name) {
      setNameError('Required');
      return;
    }
    setSubmitting(true);
    const outcome = await saveList({ name, note: values.note ?? '' }, list);
    setSubmitting(false);
    if (outcome.ok || outcome.gone)
      pop();
  };

  return (
    <Form
      navigationTitle={list ? 'Edit List' : 'New List'}
      isLoading={submitting}
      actions={(
        <ActionPanel>
          <Action.SubmitForm
            title={list ? 'Save List' : 'Create List'}
            icon={list ? Icon.Check : Icon.Plus}
            onSubmit={(v: Values) => void submit(v)}
          />
        </ActionPanel>
      )}
    >
      <Form.TextField
        id="name"
        title="Name"
        placeholder="Required"
        defaultValue={list?.name ?? ''}
        error={nameError}
        onChange={(v) => {
          if (nameError && v.trim())
            setNameError(undefined);
        }}
      />
      <Form.TextArea id="note" title="Note" defaultValue={list?.note ?? ''} />
    </Form>
  );
}
