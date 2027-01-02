/** Names a copy of the app that is not the one people work in, such as DEV. Empty for that one. Set by the image: see "Deployments" in docker/README.md. */
export const DEPLOYMENT: string = import.meta.env.VITE_DEPLOYMENT_LABEL ?? ''
