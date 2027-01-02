/** Beside the form: what a server of this kind is asked and has to answer, and how to get one. */

import { useId } from 'react'
import toast from 'react-hot-toast'
import { Choices } from '@/components/annotation/PanelParts'
import { Button } from '@/components/ui/button'
import { Copy } from '@/components/ui/icons'
import { tabClass } from '@/components/ui/tab-class'
import { copyText } from '@/lib/clipboard'
import { withoutSecrets } from '@/lib/curl'
import { CodeBlock } from './CodeBlock'
import { exchangesOf } from './contract'
import type { KindId } from './kinds'
import { promptFor, type Way } from './prompts'

export type GuidePart = 'contract' | 'prompt'

const PARTS: [GuidePart, string][] = [['contract', 'Request and answer'], ['prompt', 'Make it with AI']]

const WAYS: ReadonlyArray<{ value: Way; name: string; description: string }> = [
  { value: 'build', name: 'I have the code of the model', description: 'Adds the endpoint to your inference API.' },
  { value: 'convert', name: 'I have an API already', description: 'Makes a small server that translates between your API and this app. Your API stays as it is.' },
]

const firstStep: Record<Way, string> = {
  build: 'Open the code of your model in an AI that can write and run code, such as Claude Code. Paste the prompt there.',
  convert: 'Open an empty folder in an AI that can write and run code, such as Claude Code. Paste the prompt there.',
}

interface ServerGuideProps {
  kind: KindId
  address: string
  hasToken: boolean
  modelName: string
  /** A command that somebody pasted and that works with an API of another form. */
  otherApi: string
  part: GuidePart
  onPart: (part: GuidePart) => void
  way: Way
  onWay: (way: Way) => void
}

export function ServerGuide({ kind, address, hasToken, modelName, otherApi, part, onPart, way, onWay }: ServerGuideProps) {
  const id = useId()
  const prompt = promptFor(kind, way, way === 'convert' ? withoutSecrets(otherApi) : '')
  const copy = () => void copyText(prompt).then(() => toast.success('Prompt copied'), () => toast.error('Could not copy. Open the prompt below and copy it yourself.'))
  return (
    <section aria-label="What your server must do" className="min-w-0">
      <div role="tablist" aria-label="What your server must do" className="flex h-11 gap-6 border-b border-rule px-6">
        {PARTS.map(([value, name]) => (
          <button
            key={value} type="button" role="tab" id={`${id}-${value}`} aria-selected={part === value} aria-controls={`${id}-panel`} tabIndex={part === value ? 0 : -1} className={tabClass(part === value)}
            onClick={() => onPart(value)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              const next = value === 'contract' ? 'prompt' : 'contract'
              onPart(next)
              document.getElementById(`${id}-${next}`)?.focus()
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${part}`} className="space-y-6 px-6 py-5">
        {part === 'contract' ? (
          <>
            {kind === 'sam3' && <p className="text-sm text-gray-700">This app has SAM3 already. Register one only if it runs on another server. For the SAM3 service of another AnnotateANU, the address ends in /api/v1/sam3.</p>}
            {exchangesOf(kind, { address, hasToken, modelName }).map(({ title, curl, answer, notes }, i) => (
              <div key={title} className="space-y-2">
                <h3 className="type-name text-gray-900">{i + 1}. {title}</h3>
                <CodeBlock name="The app sends" canCopy>{curl}</CodeBlock>
                <CodeBlock name="Your server answers">{answer}</CodeBlock>
                {notes.length > 0 && <ul className="list-disc space-y-0.5 pl-4 text-xs text-gray-600">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
              </div>
            ))}
          </>
        ) : (
          <>
            {kind === 'visionLlm' && <p className="text-sm text-gray-700">Hosted models, vLLM and Ollama need none of this. Enter their address on the form.</p>}
            <Choices name="What do you have?" options={WAYS} value={way} onChange={onWay} />
            <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-700 marker:text-gray-600">
              <li>{firstStep[way]}</li>
              {way === 'convert' && <li>{otherApi ? 'The curl command you pasted is in the prompt, without its secrets.' : 'Paste a curl command that works with your API in the form. It then becomes a part of the prompt, without its secrets.'}</li>}
              <li>Let it build the server and run the tests in the prompt.</li>
              <li>Start the server where the server of this app can reach it.</li>
              <li>Enter its address here and try it on a photo.</li>
            </ol>
            <Button type="button" onClick={copy}><Copy />Copy the prompt</Button>
            <CodeBlock name="The prompt" wraps>{prompt}</CodeBlock>
          </>
        )}
      </div>
    </section>
  )
}
