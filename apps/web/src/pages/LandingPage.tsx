import { useEffect, useState } from 'react'
import '../components/landing/landing.css'
import Features from '../components/landing/Features'
import Footer from '../components/landing/Footer'
import Models from '../components/landing/Models'
import Navigation from '../components/landing/Navigation'
import Story from '../components/landing/Story'
import Ways from '../components/landing/Ways'

function LandingPage() {
  const [solid, setSolid] = useState(false)

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > window.innerHeight * 0.3)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Phones colour the browser's own bar with this. The app's page is a pale grey, this one is white.
  useEffect(() => {
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const before = theme?.content
    if (theme) theme.content = '#ffffff'
    return () => {
      if (theme && before) theme.content = before
    }
  }, [])

  return (
    <div className="lp">
      <Navigation solid={solid} />
      <main>
        <Story />
        <Models />
        <Ways />
        <Features />
      </main>
      <Footer />
    </div>
  )
}

export default LandingPage
