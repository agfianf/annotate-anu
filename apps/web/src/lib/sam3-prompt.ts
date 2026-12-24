/** Sending prompts to SAM3. An image can be prepared ahead of its first prompt and is then named by a key instead of travelling along again. */

type Field = string | number | boolean | number[] | Array<number[]> | undefined

export interface PromptImage {
  /** The file itself or a way to get it, which is only used when the key does not do. */
  image: File | (() => Promise<File>)
  image_key?: string
}

function formData(fields: Record<string, Field | File>): FormData {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue
    if (value instanceof File) form.append(name, value)
    else form.append(name, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
  return form
}

const isExpired = (error: unknown) => (error as { response?: { status?: number } })?.response?.status === 409

/** Prompt by key when there is one. The server keeps few images; when this one is gone it answers 409 and gets the file after all. */
export async function sendPrompt<T>(post: (form: FormData) => Promise<T>, { image, image_key, ...fields }: PromptImage & Record<string, Field | PromptImage['image']>): Promise<T> {
  const rest = fields as Record<string, Field>
  if (image_key) {
    try {
      return await post(formData({ image_key, ...rest }))
    } catch (error) {
      if (!isExpired(error)) throw error
    }
  }
  return post(formData({ image: typeof image === 'function' ? await image() : image, ...rest }))
}

export type PreparedKind = 'boxes' | 'points'

/** How many images of a kind the server keeps (SAM3_FEATURE_CACHE_SIZE). */
const KEPT = 4

/** Images the server has been told about, each prepared once per kind of prompt as long as the server may still have it. */
export class PreparedImages {
  private keys: Record<PreparedKind, Map<string, Promise<string | undefined>>> = { boxes: new Map(), points: new Map() }

  /** Rejections are swallowed: without a key the image is sent with the prompt, as if nothing had been prepared. */
  prepare(kind: PreparedKind, imageId: string, send: () => Promise<string>): void {
    const keys = this.keys[kind]
    if (keys.has(imageId)) return
    keys.set(imageId, send().catch(() => {
      keys.delete(imageId)
      return undefined
    }))
    if (keys.size > KEPT) keys.delete(keys.keys().next().value!)
  }

  /** The key of an image, waiting for it when the image is just being prepared: sending it a second time would not be faster. */
  async key(kind: PreparedKind, imageId: string): Promise<string | undefined> {
    return this.keys[kind].get(imageId)
  }
}
