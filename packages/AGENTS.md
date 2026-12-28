# Shared packages

Shared packages that client components import, such as `shared-validators`, may import only types from the root of `@voter-file-tool/shared-prisma`. A runtime import or re-export pulls Prisma Client's Node code into the browser build and breaks it. Browser code that needs a runtime helper from it uses a separate entry point that imports only types from Prisma, as `shared-prisma/committeeResidency` does.
