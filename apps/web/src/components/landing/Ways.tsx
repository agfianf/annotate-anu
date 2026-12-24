import { Link } from '@tanstack/react-router'
import { useAuth } from '../../contexts/AuthContext'

/** The two ways into the app: without an account, or with a team. */
function Ways() {
  const { isAuthenticated } = useAuth()
  return (
    <section className="lp-ways" id="start">
      <div className="lp-wrap">
        <div className="lp-lead">
          <h2 className="lp-title">Start alone or with your team</h2>
        </div>
        <div className="lp-ways-grid">
          <div className="lp-way lp-solo">
            <h3>On your own</h3>
            <p>Open the canvas, drop in a folder of images and go. Your work stays in this browser until you export it.</p>
            <ul>
              <li>No account</li>
              <li>Text, box and click prompts</li>
              <li>COCO and YOLO export</li>
            </ul>
            <Link to="/annotation" className="lp-button lp-button-main">Start annotating</Link>
          </div>
          <div className="lp-way lp-team">
            <h3>With your team</h3>
            <p>Split a dataset into tasks and jobs, hand them out, and review what comes back before it is approved.</p>
            <ul>
              <li>Projects, tasks and jobs</li>
              <li>Roles and approvals</li>
              <li>Shared models</li>
              <li>Versioned exports</li>
            </ul>
            <div className="lp-actions">
              {isAuthenticated
                ? <Link to="/dashboard" className="lp-button lp-button-main">Go to dashboard</Link>
                : (
                  <>
                    <Link to="/login" className="lp-button lp-button-main">Log in</Link>
                    <Link to="/register" className="lp-button lp-button-quiet">Create account</Link>
                  </>
                )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export default Ways
