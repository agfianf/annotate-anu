import { Link } from '@tanstack/react-router'
import { useAuth } from '../../contexts/AuthContext'
import { CrystalLogo } from '../crystal/CrystalLogo'
import { REPOSITORY } from './links'

interface NavigationProps {
  /** Once the page has scrolled, and something is under the bar. */
  solid: boolean
}

function Navigation({ solid }: NavigationProps) {
  const { isAuthenticated } = useAuth()
  return (
    <header className="lp-nav" data-solid={solid}>
      <div className="lp-wrap">
        <Link to="/" className="lp-brand" aria-label="AnnotateANU home">
          <CrystalLogo size={40} />
          AnnotateANU
        </Link>
        <nav className="lp-links" aria-label="Main">
          <a href="#features" className="lp-wide">Features</a>
          <a href={REPOSITORY} target="_blank" rel="noopener noreferrer" className="lp-wide">GitHub</a>
          {isAuthenticated
            ? <Link to="/dashboard" className="lp-enter">Dashboard</Link>
            : <Link to="/login" className="lp-enter">Log in</Link>}
        </nav>
      </div>
    </header>
  )
}

export default Navigation
