const FEATURES = [
  ['Whole folders at once', 'Run one prompt over every image you have open, and check the results afterwards.'],
  ['Find bad images early', 'Blurred, dark, washed out and near-identical images are flagged in the background.'],
  ['Tags that say no', 'Include a tag, exclude it or ignore it, and combine them with AND and OR.'],
  ['See where objects sit', 'A heatmap shows which parts of the frame your annotations cover and which they never do.'],
  ['Know who made what', 'Every annotation keeps its source and confidence, so you can review the uncertain ones first.'],
  ['Take it with you', 'Export to COCO or YOLO, or as folders sorted by class, and download every version again later.'],
] as const

function Features() {
  return (
    <section className="lp-more" id="features">
      <div className="lp-wrap">
        <div className="lp-more-grid">
          <h2 className="lp-title">Everything around the labels</h2>
          <dl>
            {FEATURES.map(([name, text]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  )
}

export default Features
