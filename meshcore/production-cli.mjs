import { resolve,dirname } from 'node:path'
import { privatePath,initializeProduction,initializeStaging,backupProduction } from './production-data.mjs'

try {
 const [command,db,original,sha]=process.argv.slice(2)
 if(command==='initialize'&&db&&original&&sha){
  const result=await initializeProduction(resolve(db),resolve(original),sha)
  console.log(JSON.stringify(result))
 }else if(command==='initialize-staging'&&db&&!original){
  console.log(JSON.stringify(await initializeStaging(resolve(db))))
 }else if(['backup','backup-staging'].includes(command)&&db&&!original){
  const path=await privatePath(resolve(db))
  console.log(await backupProduction(path,resolve(dirname(path),'backups'),{staging:command==='backup-staging'}))
 }else throw new Error('Usage: node production-cli.mjs initialize PRIVATE_DB ORIGINAL_JSON EXPECTED_SHA256 | initialize-staging PRIVATE_DB | backup PRIVATE_DB | backup-staging PRIVATE_DB')
}catch(error){console.error(error.message);process.exitCode=1}
