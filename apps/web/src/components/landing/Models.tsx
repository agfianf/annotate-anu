const MODELS = [
  ['SAM3, built in', 'Type a word, draw a rough box or click on an object, and get a clean outline. For one image or a whole folder.'],
  ['The ones you trained', 'Upload YOLO weights or point to an HTTP endpoint. Your model then sits next to the others in the same canvas.'],
  ['Vision LLMs', 'Let one look through your images and suggest tags, so that there is something to filter on from the first day.'],
] as const

/** The kinds of models that can do the first pass. */
function Models() {
  return (
    <section className="lp-models" id="models">
      <div className="lp-wrap">
        <div className="lp-lead">
          <h2 className="lp-title">Use the right model for each image</h2>
          <p>No single model is best at everything. Run several on the same images and keep what each does well.</p>
        </div>
        <dl>
          {MODELS.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

export default Models
