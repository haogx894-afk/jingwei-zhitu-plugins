import { siteAsset } from '@/api/deployment'
import type { ReactNode } from 'react'

const GLYPH_SIZE = {
  sm: 'size-8',
  md: 'size-10',
} as const

/** 经纬知图 品牌标识，落地页、登录页、工作台与管理台共用。 */
export default function BrandMark({
  size = 'md',
  className = '',
  children,
}: {
  size?: keyof typeof GLYPH_SIZE
  className?: string
  children?: ReactNode
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <span
        className={`grid shrink-0 place-items-center overflow-hidden ${GLYPH_SIZE[size]}`}
        aria-hidden
      >
        <img src={siteAsset("/brand/icon.svg")} alt="" className="brand-icon-light size-full object-contain" /><img src={siteAsset("/brand/icon-white.svg")} alt="" className="brand-icon-dark size-full object-contain" />
      </span>
      {children}
    </span>
  )
}
