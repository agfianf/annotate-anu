import { useState } from 'react'
import { REPOSITORY } from './links'

const COMMANDS = `git clone ${REPOSITORY}.git
cd annotate-anu
for app in api-inference api-core web; do cp apps/$app/.env.example apps/$app/.env; done
# put your HF_TOKEN in apps/api-inference/.env
make docker-up`

/** How to run it, and the end of the page. */
function Footer() {
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no')

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(COMMANDS)
      setCopied('yes')
    } catch {
      // Browsers only allow this on https and localhost, and a server of your own may be neither.
      setCopied('failed')
    }
    setTimeout(() => setCopied('no'), 2200)
  }

  return (
    <footer className="lp-end">
      <div className="lp-wrap">
        <div className="lp-host">
          <div>
            <h2 className="lp-title">Your images stay on your server</h2>
            <p>
              AnnotateANU is free, open source and runs in Docker on a machine you own. The built-in SAM3 needs a Hugging
              Face token with access to it, and an NVIDIA GPU if you want answers fast.
            </p>
          </div>
          <div className="lp-shell">
            <button type="button" className="lp-button lp-button-quiet" onClick={() => void copy()}>
              <span role="status">{{ no: 'Copy commands', yes: 'Copied', failed: 'Select and copy by hand' }[copied]}</span>
            </button>
            <pre tabIndex={0} aria-label="Commands to install AnnotateANU"><code>{COMMANDS}</code></pre>
          </div>
        </div>
        <div className="lp-foot">
          <nav aria-label="Project">
            <a href={REPOSITORY} target="_blank" rel="noopener noreferrer">GitHub</a>
            <a href={`${REPOSITORY}/tree/main/docs`} target="_blank" rel="noopener noreferrer">Documentation</a>
            <a href={`${REPOSITORY}/blob/main/CHANGELOG.md`} target="_blank" rel="noopener noreferrer">Changelog</a>
            <a href={`${REPOSITORY}/issues`} target="_blank" rel="noopener noreferrer">Report a problem</a>
            <a href="https://huggingface.co/facebook/sam3" target="_blank" rel="noopener noreferrer">SAM3 model</a>
          </nav>
          <p>Version {__APP_VERSION__}, MIT licence, {new Date().getFullYear()}</p>
        </div>
        <span className="lp-mark" aria-hidden="true">AnnotateANU</span>
      </div>
    </footer>
  )
}

export default Footer
