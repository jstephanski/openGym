import { useState } from 'react'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { platformNow } from '../lib/platform-now.js'

// No iframe, thumbnail or YouTube request until the user chooses to watch. The card says where the
// video comes from, because that tap is the moment Google sees the phone's address
// (website/privacy.html). The player is youtube-nocookie.com, the only frame host the web image's
// CSP allows (web/Dockerfile). It asks for the origin as its referrer itself: the instance's page
// policy is same-origin, and YouTube's embed refuses to play without one (Error 153).
//
// The iPhone app opens the video in YouTube instead: its page origin is capacitor://localhost,
// which can't send a referrer at all.
function fmtStart(sec) {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

export default function YouTubeVideo({ videoId, start = 0, compact, mini }) {
  const [playing, setPlaying] = useState(false)
  const [posterErr, setPosterErr] = useState(false)
  const inline = platformNow() !== 'ios'
  const sec = Number.isInteger(start) && start > 0 ? start : 0
  const open = e => {
    e.stopPropagation()
    window.open('https://www.youtube.com/watch?v=' + videoId + (sec ? '&t=' + sec + 's' : ''), '_blank', 'noopener,noreferrer')
  }
  const poster = 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg'
  return <div className={'youtube-video' + (compact ? ' compact' : '')} data-swipe-ignore>
    {playing ? <>
      <iframe title={t('Watch video') + ' · YouTube'}
        src={'https://www.youtube-nocookie.com/embed/' + videoId + '?autoplay=1&playsinline=1' + (sec ? '&start=' + sec : '')}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin" />
      <div className="youtube-actions">
        <button type="button" className="btn sm" onClick={e => { e.stopPropagation(); setPlaying(false) }}>{t('Close')}</button>
        <button type="button" className="btn sm" onClick={open}>{t('Open link')} · YouTube</button>
      </div>
    </> : mini ? <button type="button" className="exlink-card mini"
      onClick={e => { if (inline) { e.stopPropagation(); setPlaying(true) } else open(e) }}>
      <span className="exlink-icon"><Icon name="play" /></span>
      <span className="exlink-meta"><span className="exlink-title">{t('Watch video')}{sec ? ' · ' + fmtStart(sec) : ''}</span></span>
      <Icon name="chevronRight" className="exlink-arr" />
    </button> : <button type="button" className="exlink-card yt-card"
      onClick={e => { if (inline) { e.stopPropagation(); setPlaying(true) } else open(e) }}>
      {!posterErr && <span className="yt-poster">
        <img src={poster} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setPosterErr(true)} />
        <span className="yt-play" aria-hidden="true"><Icon name="play" /></span>
        {sec > 0 && <span className="yt-time">{fmtStart(sec)}</span>}
      </span>}
      <span className="yt-bar">
        <span className="exlink-icon"><Icon name="play" /></span>
        <span className="exlink-meta"><span className="exlink-title">{t('Watch video')}{sec ? ' · ' + fmtStart(sec) : ''}</span>
          <span className="exlink-sub">{inline ? t('Plays from YouTube, and only once you tap') : t('Opens in YouTube')}</span></span>
        <Icon name="chevronRight" className="exlink-arr" />
      </span>
    </button>}
  </div>
}
