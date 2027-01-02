/** The text to give to an AI that can write code, so that a server comes to answer as this app expects. */

import { EXAMPLE_ADDRESS, exchangesOf } from './contract.ts'
import { isStandard, nameOfKind, type KindId, type StandardKind } from './kinds.ts'

/** Into the inference code of a model, or as a small service in front of an API that stays as it is. */
export type Way = 'build' | 'convert'

const code = (text: string) => `\`\`\`\n${text}\n\`\`\``

const routes = (kind: KindId) => exchangesOf(kind, { address: '{address}', hasToken: false })
  .map(({ title, curl, answer, notes }, i) => [`### ${i + 1}. ${title}`, code(curl), 'The answer:', code(answer), ...(notes.length > 0 ? [notes.map(note => `- ${note}`).join('\n')] : [])].join('\n\n'))
  .join('\n\n')

const COMMON_RULES = [
  'Positions are in pixels of the picture as it was received, from its top left corner, not of the model\'s input. Undo every resize and padding.',
  'Pictures are JPEG or PNG, arrive upright and without a note on how to turn them. Do not turn them.',
  'They come in their original size. Accept at least 50 MB and 100 megapixels for one picture, and answer within 2 minutes.',
]

const rulesOf = (kind: KindId): string[] => {
  if (kind === 'sam3') return [
    ...COMMON_RULES,
    '"threshold" is how sure the model must be of an object, "mask_threshold" which pixels belong to it, and "simplify_tolerance" by how many pixels an outline may move to save points. All are numbers sent as text.',
    'GET /health answers 200 only when the model is loaded, and 503 until then.',
    'Errors have a real HTTP status (401, 413, 422, 503, 500) and {"message": "one sentence"}.',
  ]
  if (kind === 'visionLlm') return [
    'Follow the OpenAI chat completions format. Pictures come as data URLs in "image_url".',
    'Pass the text of the question on to the model unchanged. It says in which form the answer is wanted.',
    'If "response_format" with a JSON schema is not supported, answer 400 or 422. The app then asks again without it.',
    'Errors have a real HTTP status and {"error": {"message": "one sentence"}}.',
  ]
  return [
    kind === 'classifier' ? '"kind" is always "labels" for a model of this kind.' : `"kind" is always "objects" for a model of this kind, and "outlines" is ${kind === 'segmenter'}.`,
    ...(kind === 'classifier' ? COMMON_RULES.slice(1) : COMMON_RULES),
    '"image" can come several times in one request, from 1 to "max_batch", which /info may name and which is 1 otherwise. Leave it at 1 if you are not sure. "results" has one entry for each picture, in the order received, also for a single picture.',
    'A picture that cannot be read gets {"error": "short reason"} in its place. The others are still answered, with status 200, also when no picture could be read.',
    'A picture gets the same answer alone and among others, from the same code and the same weights.',
    ...(kind === 'classifier' ? ['Apply softmax exactly once. Check whether the model does it already.'] : ['"threshold" is optional, from 0 to 1. Objects with that score or a higher one are in the answer. Without it use the one of the model and name it in /info as "threshold".']),
    'GET /info answers 200 only when the model is loaded and can answer, and 503 until then. It may also name "weights_sha256", and "input" with how a picture is prepared, such as {"color": "rgb", "size": [640, 640], "resize": "letterbox"}.',
    'Errors of the whole request have a real HTTP status and {"message": "one sentence"}: 401 wrong token, 404 no such model, 413 too many or too large, 422 a field is wrong, 503 busy or loading, 500 the model failed.',
  ]
}

const BUILD_FIRST = `## First, find out how the model was trained

Read the training code and not only the inference code, because they may disagree. Write down, with file and line: the order of the colours (RGB or BGR), the input size, how pictures are resized (stretch, letterbox, crop) and with which interpolation, the scaling, mean and std, what is behind transparent parts, and the label names in the order of the model's outputs. If you cannot find one of these, ask me. Do not guess.

Then prepare pictures exactly like that. OpenCV opens files as BGR and Pillow as RGB. Ultralytics reads numpy arrays as BGR and Pillow images as RGB. A model that gets the wrong order still answers, only worse.`

const convertFirst = (kind: KindId, example: string) => `## First, look at the API that is there

${example ? `This request works today. I took the secrets out, so ask me for them as environment variables:\n\n${code(example)}` : 'Ask me for a request that works today, and for the address. Secrets come from environment variables, never from the code.'}

Send it one photo and look at the real answer before you write anything. Write down the names of the fields, what positions are measured in (pixels of the original, pixels of a smaller picture, or 0 to 1), the order of the corners of a box${isStandard(kind) ? ', and whether labels are names or numbers. For numbers, ask me for the names' : ''}.

The service only translates. How that API prepares a picture stays as it is, so if its answers are wrong today they stay wrong. Tell me if something looks wrong, such as boxes that are shifted or an unlikely class, and do not correct it in here.`

const standardTests = (kind: StandardKind, way: Way) => [
  way === 'build'
    ? 'Run one real photo through the training code and through the endpoint. Labels must match, and scores may differ by 0.01 at most. If not, find the reason before you go on.'
    : 'Send one real photo to the API and to your service. Labels, scores and positions must match.',
  ...(way === 'build' ? ['Swap red and blue in that photo and send it. If the answer now fits the training code better, the order of the colours is wrong.'] : []),
  'Send a good photo, a text file and a good photo in one request, if "max_batch" allows it. The middle entry is an error and the others are answered as if they were alone.',
  ...(kind === 'classifier' ? ['Add up the scores of one photo. They make 1.'] : ['Draw the answer on a photo that is not square, and show it to me.']),
]

const testsOf = (kind: KindId, way: Way): string[] => {
  if (isStandard(kind)) return standardTests(kind, way)
  if (kind === 'sam3') return ['Ask for something that is on a photo that is not square, draw the boxes and outlines on it, and show it to me.', 'Ask for something that is not there. The three lists are empty and the status is 200.']
  return ['Send a photo and ask what is on it.', 'Send the request of step 2 and show me the whole answer.']
}

/** `example` is a curl command that works with the API to convert. It must have no secrets in it (`withoutSecrets`). */
export function promptFor(kind: KindId, way: Way, example = ''): string {
  const what = way === 'build'
    ? 'Work in this repository. Add the endpoint next to what exists, and do not change existing routes.'
    : 'Make a small HTTP service that stands in front of an inference API I already have and translates between the two. Do not change that API. Use as few packages as possible and add a Dockerfile.'
  return [
    `# An endpoint for my model: ${nameOfKind(kind)}`,
    `I want to use my model in an annotation app. The app calls an address and expects the requests and answers below. ${what}`,
    way === 'build' ? (kind === 'visionLlm' ? 'If the weights run in vLLM or Ollama, use that instead of writing a server: they have this format already.' : BUILD_FIRST) : convertFirst(kind, example.trim()),
    `## Then build these routes\n\n{address} is where this model is reached, such as ${EXAMPLE_ADDRESS[kind]}. With several models on one server, each has its own. Ask me for the name of the model if you do not find it. If a token is required, every route reads it from "Authorization: Bearer <token>", although the commands below leave it out. Ask me whether one is.`,
    routes(kind),
    `## Rules\n\n${rulesOf(kind).map(rule => `- ${rule}`).join('\n')}`,
    `## Finally, test it and show me the results\n\n${[...testsOf(kind, way), 'Run each curl command above against the running server, with a real photo.'].map((test, i) => `${i + 1}. ${test}`).join('\n')}\n\nThen tell me the address to enter in the app. The server of the app must be able to reach it, so listen on 0.0.0.0 and not only on localhost.`,
  ].join('\n\n')
}
