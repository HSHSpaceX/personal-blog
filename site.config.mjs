// The sole source for this site's canonical origin. Include the trailing slash.
export const SITE_BASE_URL = 'https://hsh-personal-blog.pages.dev/';
// 并存规则：与主域一同有效的镜像站基址（含尾斜杠）。账号重定向跟随当前域名，
//  Supabase 后台的重定向白名单需包含这些域名，否则登录回跳会被拒。
export const SITE_MIRROR_BASE_URLS = ['https://hshspacex.github.io/personal-blog/'];
// Public browser settings only. The publishable key is safe to expose; never put service_role here.
export const SUPABASE_URL = 'https://hscqeswnscnvkdthhlfp.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_drEt9arRJwcLcMT_t8CSRQ_rM2rbqE1';
export const JOIN_REQUEST_URL = '';
export const GITHUB_OWNER = 'HSHSpaceX';
export const GITHUB_REPO = 'personal-blog';
