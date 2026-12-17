import { env, isAwsCognitoConfigured } from '../../config/env.ts';
import type { UserRole } from '../../../src/types/hotel.ts';

/**
 * AWS Cognito Adapter
 * In AWS deployment, Cognito User Pool groups ("CUSTOMER", "STAFF", "ADMIN")
 * map directly to the application's RBAC roles. When COGNITO_USER_POOL_ID and
 * COGNITO_CLIENT_ID are supplied, JWT verification against Cognito JWKS can be enabled.
 */
export function getCognitoConfiguration() {
  return {
    configured: isAwsCognitoConfigured(),
    region: env.awsRegion,
    userPoolId: env.cognitoUserPoolId || null,
    clientId: env.cognitoClientId || null,
    jwksUri: isAwsCognitoConfigured()
      ? `https://cognito-idp.${env.awsRegion}.amazonaws.com/${env.cognitoUserPoolId}/.well-known/jwks.json`
      : null,
    groupRoleMapping: {
      ADMIN: 'ADMIN' as UserRole,
      STAFF: 'STAFF' as UserRole,
      CUSTOMER: 'CUSTOMER' as UserRole,
    },
  };
}
