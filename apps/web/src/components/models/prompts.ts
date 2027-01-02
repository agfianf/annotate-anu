/** The text to give to an AI that can write code, so that a server comes to answer as this app expects. */

import { EXAMPLE_ADDRESS, exchangesOf } from './contract.ts'
import { isStandard, nameOfKind, type KindId, type StandardKind } from './kinds.ts'

/** Into the inference code of a model, or as a small service in front of an API that stays as it is. */
export type Way = 'build' | 'convert'

const code = (text: string) => `\`\`\`\n${text}\n\`\`\``

const routes = (kind: KindId) => exchangesOf(kind, { address: '{address}', hasToken: false })
  .map(({ title, curl, answer, notes }, i) => [`### ${i + 1}. ${title}`, code(curl), 'The answer:', code(answer), ...(notes.length > 0 ? [notes.map(note => `- ${note}`).join('\n')] : [])].join('\n\n'))
  .join('\n\n')

const POSITIONS: Record<Way, string> = {
  build: 'Positions are in pixels of the picture as it was received, from its top left corner, not of the model\'s input. Undo every resize and padding.',
  convert: 'Positions are in pixels of the picture as it was received, from its top left corner. If the API measures in something else, convert it.',
}

const picturesRules = (way: Way) => [
  'Pictures are JPEG or PNG, arrive upright and without a note on how to turn them. Do not turn them.',
  way === 'build'
    ? 'They come in their original size. Accept at least 50 MB for one picture, and answer within 2 minutes.'
    : 'They come in their original size. Accept at least 50 MB for one picture, and answer a request within 2 minutes. Find out what the API allows. If that is less, answer 413 to what is too large and tell me. Do not shrink pictures.',
]

const standardRules = (kind: StandardKind, way: Way): string[] => {
  const isClassifier = kind === 'classifier'
  return [
    isClassifier ? '"kind" is always "labels" for a model of this kind.' : `"kind" is always "objects" for a model of this kind, and "outlines" is ${kind === 'segmenter'}.`,
    `"version" tells one set of weights from the next. Use the version that the ${way === 'build' ? 'model' : 'model behind the API'} has. If you do not find it, ask me.`,
    ...(isClassifier ? [] : [POSITIONS[way]]),
    ...(kind === 'segmenter' ? ['An outline with a point for every pixel is hard to edit. Leave out the points without which the line moves by less than 1 pixel.'] : []),
    ...picturesRules(way),
    `"image" can come several times in one request, from 1 to "max_batch", which /info may name and which is 1 otherwise. ${way === 'build' ? 'Leave it at 1 if you are not sure.' : 'If the API takes one picture at a time, leave it at 1.'} "results" has one entry for each picture, in the order received, also for a single picture.`,
    `A picture that cannot be read gets {"error": "short reason"} in its place. The others are still answered, with status 200, also when no picture could be read.${way === 'convert' ? ' A picture that the API refuses (400, 415 or 422) gets one too. If the API answers a broken picture as if it had failed itself, check that a picture can be read before you send it on.' : ''}`,
    `A picture gets the same answer alone and among others${way === 'build' ? ', from the same code and the same weights' : ''}.`,
    ...(!isClassifier
      ? [`"threshold" is optional, from 0 to 1. Objects with that score or a higher one are in the answer. Without it use the one of the model and name it in /info as "threshold".${way === 'convert' ? ' If you do not find it, ask me, and always send one to the API, so that /info stays true.' : ''}`]
      : way === 'build'
        ? ['Apply softmax exactly once. Check whether the model does it already.']
        : ['The scores of all labels make 1, give or take 0.001. If those of the API do not, tell me. Do not stretch them.']),
    ...(way === 'build'
      ? ['GET /info answers 200 only when the model is loaded and can answer, and 503 until then. It may also name "weights_sha256", and "input" with how a picture is prepared, such as {"color": "rgb", "size": [640, 640], "resize": "letterbox"}.']
      : ['GET /info answers 200 while the API answers, and 503 otherwise. Ask its health route for that, or another one that costs little. Never send it a picture for this.']),
    'Errors of the whole request have a real HTTP status and {"message": "one sentence"}: 401 wrong token, 404 no such model, 413 too many or too large, 422 a field is wrong, 503 busy or loading, 500 the model failed.',
    ...(way === 'convert' ? ['When the API cannot be reached, is busy or takes too long, answer 503. For its other errors answer 500, also for a 401: that one means that the secret for the API is wrong, and not the token of the app.'] : []),
  ]
}

const rulesOf = (kind: KindId, way: Way): string[] => {
  if (kind === 'sam3') return [
    POSITIONS[way],
    ...picturesRules(way),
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
  return standardRules(kind, way)
}

const BUILD_FIRST = `## First, find out how the model was trained

Read the training code and not only the inference code, because they may disagree. Write down, with file and line: the order of the colours (RGB or BGR), the input size, how pictures are resized (stretch, letterbox, crop) and with which interpolation, the scaling, mean and std, what is behind transparent parts, and the label names in the order of the model's outputs. If you cannot find one of these, ask me. Do not guess.

Then prepare pictures exactly like that. OpenCV opens files as BGR and Pillow as RGB. Ultralytics reads numpy arrays as BGR and Pillow images as RGB. A model that gets the wrong order still answers, only worse.`

/** What an answer of the API can lack, for each kind. */
const LOOK_AT: Record<KindId, string> = {
  classifier: 'Write down the names of the fields, and whether labels are names or numbers. For numbers, ask me for the names. I need the score of every label: if the API gives only the best few, ask it for all of them.',
  detector: 'Write down the names of the fields, what positions are measured in (pixels of the original, pixels of a smaller picture, or 0 to 1), the order of the corners of a box, and whether labels are names or numbers. For numbers, ask me for the names. If there is no label, ask me for the name of the one class.',
  segmenter: 'Write down the names of the fields, what positions are measured in (pixels of the original, pixels of a smaller picture, or 0 to 1), the order of the corners of a box, whether an object can have several outlines, and whether labels are names or numbers. For numbers, ask me for the names. If there is no label, ask me for the name of the one class.',
  sam3: 'Write down the names of the fields, what positions are measured in (pixels of the original, pixels of a smaller picture, or 0 to 1), the order of the corners of a box, and how outlines are given.',
  visionLlm: 'Write down the names of the fields, and how a picture and a question are sent.',
}

const convertFirst = (kind: KindId, example: string) => `## First, look at the API that is there

${example ? `This request works today. If it had secrets, I took them out, so ask me for them as environment variables:\n\n${code(example)}` : 'Ask me for a request that works today, and for the address. Secrets come from environment variables, never from the code.'}

Ask me for a photo, send it and look at the real answer before you write anything.${kind === 'classifier' || kind === 'visionLlm' ? '' : ' Send it at half its size too, and a photo with nothing to find.'} ${LOOK_AT[kind]}

Others may be using that API. Send it one photo at a time, and keep its answers so that you need not ask again.

The service only translates. How that API prepares a picture stays as it is, so if its answers are wrong today they stay wrong. Tell me if something looks wrong, such as ${kind === 'classifier' ? 'an unlikely class' : 'boxes that are shifted or an unlikely class'}, and do not correct it in here.`

const standardTests = (kind: StandardKind, way: Way) => [
  way === 'build'
    ? 'Run one real photo through the training code and through the endpoint. Labels must match, and scores may differ by 0.01 at most. If not, find the reason before you go on.'
    : `Send one real photo to the API and to your service. Labels must match, and scores may differ by 0.001${kind === 'classifier' ? '' : ' and positions by 1 pixel'} at most.`,
  ...(way === 'build' ? ['Swap red and blue in that photo and send it. If the answer now fits the training code better, the order of the colours is wrong.'] : []),
  'Send a text file as the picture: status 200 and an error in its place. If "max_batch" allows it, send a good photo, a text file and a good photo in one request. The good ones are answered as if they were alone.',
  ...(kind === 'classifier' ? ['Add up the scores of one photo. They make 1, give or take 0.001.'] : ['Draw the answer on a photo that is not square, and show it to me.']),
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
    `## Then build these routes\n\n{address} is where this model is reached, such as ${EXAMPLE_ADDRESS[kind]}. One model can be at the root. With several on one server, each has its own path. Ask me for the name of the model if you do not find it. If a token is required, every route reads it from "Authorization: Bearer <token>", although the commands below leave it out. Ask me whether one is.`,
    routes(kind),
    `## Rules\n\n${rulesOf(kind, way).map(rule => `- ${rule}`).join('\n')}`,
    `## Finally, test it and show me the results\n\n${[...testsOf(kind, way), 'Run each curl command of "Then build these routes" against the running server, with a real photo, and with the token if one is required.'].map((test, i) => `${i + 1}. ${test}`).join('\n')}\n\nThen tell me the address to enter in the app. The server of the app must be able to reach it, so listen on 0.0.0.0 and not only on localhost.`,
  ].join('\n\n')
}
