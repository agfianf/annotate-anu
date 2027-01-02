/** What the app asks of a server of each kind, and what it expects back. The dialog shows it and the prompts are made of it, so that the two cannot differ. API Core has the rules in `schemas/models/standard.py`. */

import { isStandard, type KindId, type StandardKind } from './kinds.ts'

export interface Exchange {
  /** What it is for, in a few words. */
  title: string
  curl: string
  answer: string
  notes: string[]
}

interface Asked {
  address: string
  hasToken: boolean
  modelName?: string
}

/** For the address as long as none was typed. */
export const EXAMPLE_ADDRESS: Record<KindId, string> = {
  classifier: 'https://models.example.com/weather',
  detector: 'https://models.example.com/traffic',
  segmenter: 'https://models.example.com/traffic',
  sam3: 'https://sam3.example.com/api/v1/sam3',
  visionLlm: 'https://api.openai.com/v1',
}

const INFO: Record<StandardKind, string> = {
  classifier: `{
  "name": "weather",
  "version": "1",
  "kind": "labels",
  "labels": ["sunny", "cloudy", "rainy"]
}`,
  detector: `{
  "name": "traffic",
  "version": "1",
  "kind": "objects",
  "outlines": false,
  "labels": ["car", "bus"]
}`,
  segmenter: `{
  "name": "traffic",
  "version": "1",
  "kind": "objects",
  "outlines": true,
  "labels": ["car", "bus"]
}`,
}

const ANSWER: Record<StandardKind, string> = {
  classifier: `{
  "results": [
    { "scores": { "sunny": 0.91, "cloudy": 0.07, "rainy": 0.02 } }
  ]
}`,
  detector: `{
  "results": [
    {
      "objects": [
        {
          "label": "car",
          "score": 0.93,
          "box": [120, 80, 410, 300]
        }
      ]
    }
  ]
}`,
  segmenter: `{
  "results": [
    {
      "objects": [
        {
          "label": "car",
          "score": 0.93,
          "box": [120, 80, 410, 300],
          "polygon": [[120, 190], [260, 80], [410, 200], [300, 300]]
        }
      ]
    }
  ]
}`,
}

const ANSWER_NOTES: Record<StandardKind, string[]> = {
  classifier: ['Every label has a score from 0 to 1, and together they make 1.'],
  detector: ['A box is [left, top, right, bottom] in pixels of the photo that was sent.', 'A label is a name from /info, never a number.', 'Nothing found is an empty list: "objects": [].'],
  segmenter: ['Box and outline are in pixels of the photo that was sent. A box is [left, top, right, bottom].', 'An outline is one line around the object, with 3 points or more. Of an object in several parts, give the largest.', 'A label is a name from /info, never a number. Nothing found is an empty list: "objects": [].'],
}

/** One line for each part, as people write a curl command by hand. The token is never in it. */
const curl = (method: 'GET' | 'POST', url: string, hasToken: boolean, parts: string[] = []) =>
  [`curl ${method === 'POST' ? '-X POST ' : ''}'${url}'`, ...(hasToken ? [`-H "Authorization: Bearer $TOKEN"`] : []), ...parts].join(' \\\n  ')

/** As API Core puts an address and a path together. */
const at = (address: string, path: string) => `${address.trim().replace(/\/+$/, '')}${path}`.replaceAll("'", '%27')

export function exchangesOf(kind: KindId, { address, hasToken, modelName }: Asked): Exchange[] {
  const base = address.trim() || EXAMPLE_ADDRESS[kind]
  if (isStandard(kind)) {
    return [
      { title: 'Says what it is', curl: curl('GET', at(base, '/info'), hasToken), answer: INFO[kind], notes: [] },
      {
        title: 'Answers for a photo',
        curl: curl('POST', at(base, '/predict'), hasToken, [`-F 'image=@photo.jpg'`, ...(kind === 'classifier' ? [] : [`-F 'threshold=0.5'`])]),
        answer: ANSWER[kind],
        notes: ANSWER_NOTES[kind],
      },
    ]
  }
  if (kind === 'sam3') {
    const settings = [`-F 'threshold=0.5'`, `-F 'mask_threshold=0.5'`, `-F 'simplify_tolerance=1.5'`, `-F 'return_visualization=false'`]
    const ask = (mode: string, prompt: string) => curl('POST', at(base, `/inference/${mode}`), hasToken, [`-F 'image=@photo.jpg'`, `-F '${prompt}'`, ...settings])
    return [
      { title: 'Is ready', curl: curl('GET', at(base, '/health'), hasToken), answer: `{ "status": "healthy" }`, notes: [] },
      {
        title: 'Finds what you name',
        curl: ask('text', 'text_prompt=car'),
        answer: `{
  "boxes": [[120, 80, 410, 300]],
  "scores": [0.93],
  "masks": [
    { "polygons": [[[120, 190], [260, 80], [410, 200], [300, 300]]], "area": 31900 }
  ]
}`,
        notes: ['Boxes and outlines are in pixels of the photo that was sent.', 'The three lists have the same order and the same length. Nothing found is three empty lists.'],
      },
      {
        title: 'Finds what is in a box you draw',
        curl: ask('bbox', 'bounding_boxes=[[120, 80, 410, 300, 1]]'),
        answer: 'The same as above.',
        notes: ['A box is [left, top, right, bottom, 1].'],
      },
    ]
  }
  const body = JSON.stringify({
    model: modelName?.trim() || 'gpt-5',
    messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,...' } }, { type: 'text', text: 'Find these objects in the image: car ...' }] }],
  }, null, 2)
  return [
    { title: 'Lists its models', curl: curl('GET', at(base, '/models'), hasToken), answer: `{ "data": [{ "id": "${modelName?.trim() || 'gpt-5'}" }] }`, notes: [] },
    {
      title: 'Answers for a photo',
      curl: curl('POST', at(base, '/chat/completions'), hasToken, [`-H 'Content-Type: application/json'`, `-d '${body.replaceAll("'", "'\\''")}'`]),
      answer: `{
  "choices": [
    {
      "message": {
        "content": "{\\"objects\\": [{\\"label\\": \\"car\\", \\"bbox_2d\\": [120, 80, 410, 300]}]}"
      }
    }
  ]
}`,
      notes: ['This is the OpenAI chat format. Hosted models have it already, and so do vLLM and Ollama.'],
    },
  ]
}
