const base = 'px-4 py-2 rounded transition-colors disabled:bg-gray-400 disabled:cursor-not-allowed'

export const dialogButton = {
  cancel: `${base} glass hover:glass-strong text-gray-900 border border-gray-300`,
  confirm: `${base} bg-primary hover:bg-primary-hover text-primary-foreground`,
  danger: `${base} bg-red-600 hover:bg-red-700 text-white`,
}
export const dialogSelect = 'w-full px-3 py-2 bg-white border border-gray-300 rounded-md focus:border-brand-500 focus:outline-none focus-visible:ring-1 focus-visible:ring-brand-500'
