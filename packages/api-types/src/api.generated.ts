export interface paths {
    "/api/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reports that the server is running */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The server is running */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            status: "ok";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/about": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Gives the version of Reimbear and the address of its source code */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description What runs on this server */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            version: string;
                            /** @description The source code of this version */
                            sourceUrl: string;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/setup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Tells whether the first company is still to be made, and whether anyone may sign up */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            setupNeeded: boolean;
                            /** @enum {string} */
                            signups: "closed" | "open";
                        };
                    };
                };
            };
        };
        put?: never;
        /** Makes the first company and its administrator, with the setup token of the server */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        token: string;
                        companyName: string;
                        /** @enum {string} */
                        country: "AD" | "AE" | "AF" | "AG" | "AI" | "AL" | "AM" | "AO" | "AQ" | "AR" | "AS" | "AT" | "AU" | "AW" | "AX" | "AZ" | "BA" | "BB" | "BD" | "BE" | "BF" | "BG" | "BH" | "BI" | "BJ" | "BL" | "BM" | "BN" | "BO" | "BQ" | "BR" | "BS" | "BT" | "BV" | "BW" | "BY" | "BZ" | "CA" | "CC" | "CD" | "CF" | "CG" | "CH" | "CI" | "CK" | "CL" | "CM" | "CN" | "CO" | "CR" | "CU" | "CV" | "CW" | "CX" | "CY" | "CZ" | "DE" | "DJ" | "DK" | "DM" | "DO" | "DZ" | "EC" | "EE" | "EG" | "EH" | "ER" | "ES" | "ET" | "FI" | "FJ" | "FK" | "FM" | "FO" | "FR" | "GA" | "GB" | "GD" | "GE" | "GF" | "GG" | "GH" | "GI" | "GL" | "GM" | "GN" | "GP" | "GQ" | "GR" | "GS" | "GT" | "GU" | "GW" | "GY" | "HK" | "HM" | "HN" | "HR" | "HT" | "HU" | "ID" | "IE" | "IL" | "IM" | "IN" | "IO" | "IQ" | "IR" | "IS" | "IT" | "JE" | "JM" | "JO" | "JP" | "KE" | "KG" | "KH" | "KI" | "KM" | "KN" | "KP" | "KR" | "KW" | "KY" | "KZ" | "LA" | "LB" | "LC" | "LI" | "LK" | "LR" | "LS" | "LT" | "LU" | "LV" | "LY" | "MA" | "MC" | "MD" | "ME" | "MF" | "MG" | "MH" | "MK" | "ML" | "MM" | "MN" | "MO" | "MP" | "MQ" | "MR" | "MS" | "MT" | "MU" | "MV" | "MW" | "MX" | "MY" | "MZ" | "NA" | "NC" | "NE" | "NF" | "NG" | "NI" | "NL" | "NO" | "NP" | "NR" | "NU" | "NZ" | "OM" | "PA" | "PE" | "PF" | "PG" | "PH" | "PK" | "PL" | "PM" | "PN" | "PR" | "PS" | "PT" | "PW" | "PY" | "QA" | "RE" | "RO" | "RS" | "RU" | "RW" | "SA" | "SB" | "SC" | "SD" | "SE" | "SG" | "SH" | "SI" | "SJ" | "SK" | "SL" | "SM" | "SN" | "SO" | "SR" | "SS" | "ST" | "SV" | "SX" | "SY" | "SZ" | "TC" | "TD" | "TF" | "TG" | "TH" | "TJ" | "TK" | "TL" | "TM" | "TN" | "TO" | "TR" | "TT" | "TV" | "TW" | "TZ" | "UA" | "UG" | "UM" | "US" | "UY" | "UZ" | "VA" | "VC" | "VE" | "VG" | "VI" | "VN" | "VU" | "WF" | "WS" | "XK" | "YE" | "YT" | "ZA" | "ZM" | "ZW";
                        /** @description By ISO 4217. Without it, that of the country, if we have rules for it */
                        currency?: string;
                        /** @description By its IANA name. Without it, that of the capital, if we have rules for the country */
                        timeZone?: string;
                        /** @enum {string} */
                        distanceUnit?: "km" | "mile";
                        /** @enum {string} */
                        taxMode?: "rates" | "printed";
                        /** @enum {string} */
                        locale: "en" | "fr" | "de" | "it";
                        name: string;
                        email: string;
                        password: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            companyId: string;
                            /** @enum {string} */
                            next: "second-factor-setup";
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SETUP_TOKEN_INVALID";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ALREADY_SET_UP" | "ACCOUNT_EXISTS";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "WEAK_PASSWORD" | "CURRENCY_REQUIRED" | "TIME_ZONE_REQUIRED" | "UNKNOWN_CURRENCY" | "UNKNOWN_TIME_ZONE";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/companies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the companies that the session opens */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            companies: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                roles: ("employee" | "manager" | "accountant" | "admin")[];
                                ssoRequired: boolean;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Makes a company, administered by the person who asks */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name: string;
                        /** @enum {string} */
                        country: "AD" | "AE" | "AF" | "AG" | "AI" | "AL" | "AM" | "AO" | "AQ" | "AR" | "AS" | "AT" | "AU" | "AW" | "AX" | "AZ" | "BA" | "BB" | "BD" | "BE" | "BF" | "BG" | "BH" | "BI" | "BJ" | "BL" | "BM" | "BN" | "BO" | "BQ" | "BR" | "BS" | "BT" | "BV" | "BW" | "BY" | "BZ" | "CA" | "CC" | "CD" | "CF" | "CG" | "CH" | "CI" | "CK" | "CL" | "CM" | "CN" | "CO" | "CR" | "CU" | "CV" | "CW" | "CX" | "CY" | "CZ" | "DE" | "DJ" | "DK" | "DM" | "DO" | "DZ" | "EC" | "EE" | "EG" | "EH" | "ER" | "ES" | "ET" | "FI" | "FJ" | "FK" | "FM" | "FO" | "FR" | "GA" | "GB" | "GD" | "GE" | "GF" | "GG" | "GH" | "GI" | "GL" | "GM" | "GN" | "GP" | "GQ" | "GR" | "GS" | "GT" | "GU" | "GW" | "GY" | "HK" | "HM" | "HN" | "HR" | "HT" | "HU" | "ID" | "IE" | "IL" | "IM" | "IN" | "IO" | "IQ" | "IR" | "IS" | "IT" | "JE" | "JM" | "JO" | "JP" | "KE" | "KG" | "KH" | "KI" | "KM" | "KN" | "KP" | "KR" | "KW" | "KY" | "KZ" | "LA" | "LB" | "LC" | "LI" | "LK" | "LR" | "LS" | "LT" | "LU" | "LV" | "LY" | "MA" | "MC" | "MD" | "ME" | "MF" | "MG" | "MH" | "MK" | "ML" | "MM" | "MN" | "MO" | "MP" | "MQ" | "MR" | "MS" | "MT" | "MU" | "MV" | "MW" | "MX" | "MY" | "MZ" | "NA" | "NC" | "NE" | "NF" | "NG" | "NI" | "NL" | "NO" | "NP" | "NR" | "NU" | "NZ" | "OM" | "PA" | "PE" | "PF" | "PG" | "PH" | "PK" | "PL" | "PM" | "PN" | "PR" | "PS" | "PT" | "PW" | "PY" | "QA" | "RE" | "RO" | "RS" | "RU" | "RW" | "SA" | "SB" | "SC" | "SD" | "SE" | "SG" | "SH" | "SI" | "SJ" | "SK" | "SL" | "SM" | "SN" | "SO" | "SR" | "SS" | "ST" | "SV" | "SX" | "SY" | "SZ" | "TC" | "TD" | "TF" | "TG" | "TH" | "TJ" | "TK" | "TL" | "TM" | "TN" | "TO" | "TR" | "TT" | "TV" | "TW" | "TZ" | "UA" | "UG" | "UM" | "US" | "UY" | "UZ" | "VA" | "VC" | "VE" | "VG" | "VI" | "VN" | "VU" | "WF" | "WS" | "XK" | "YE" | "YT" | "ZA" | "ZM" | "ZW";
                        /** @description By ISO 4217. Without it, that of the country, if we have rules for it */
                        currency?: string;
                        /** @description By its IANA name. Without it, that of the capital, if we have rules for the country */
                        timeZone?: string;
                        /** @enum {string} */
                        distanceUnit?: "km" | "mile";
                        /** @enum {string} */
                        taxMode?: "rates" | "printed";
                        /** @enum {string} */
                        locale: "en" | "fr" | "de" | "it";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CURRENCY_REQUIRED" | "TIME_ZONE_REQUIRED" | "UNKNOWN_CURRENCY" | "UNKNOWN_TIME_ZONE";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/companies/current": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Shows the company, and what the person is in it */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            roles: ("employee" | "manager" | "accountant" | "admin")[];
                            ssoRequired: boolean;
                            /** @enum {string} */
                            country: "AD" | "AE" | "AF" | "AG" | "AI" | "AL" | "AM" | "AO" | "AQ" | "AR" | "AS" | "AT" | "AU" | "AW" | "AX" | "AZ" | "BA" | "BB" | "BD" | "BE" | "BF" | "BG" | "BH" | "BI" | "BJ" | "BL" | "BM" | "BN" | "BO" | "BQ" | "BR" | "BS" | "BT" | "BV" | "BW" | "BY" | "BZ" | "CA" | "CC" | "CD" | "CF" | "CG" | "CH" | "CI" | "CK" | "CL" | "CM" | "CN" | "CO" | "CR" | "CU" | "CV" | "CW" | "CX" | "CY" | "CZ" | "DE" | "DJ" | "DK" | "DM" | "DO" | "DZ" | "EC" | "EE" | "EG" | "EH" | "ER" | "ES" | "ET" | "FI" | "FJ" | "FK" | "FM" | "FO" | "FR" | "GA" | "GB" | "GD" | "GE" | "GF" | "GG" | "GH" | "GI" | "GL" | "GM" | "GN" | "GP" | "GQ" | "GR" | "GS" | "GT" | "GU" | "GW" | "GY" | "HK" | "HM" | "HN" | "HR" | "HT" | "HU" | "ID" | "IE" | "IL" | "IM" | "IN" | "IO" | "IQ" | "IR" | "IS" | "IT" | "JE" | "JM" | "JO" | "JP" | "KE" | "KG" | "KH" | "KI" | "KM" | "KN" | "KP" | "KR" | "KW" | "KY" | "KZ" | "LA" | "LB" | "LC" | "LI" | "LK" | "LR" | "LS" | "LT" | "LU" | "LV" | "LY" | "MA" | "MC" | "MD" | "ME" | "MF" | "MG" | "MH" | "MK" | "ML" | "MM" | "MN" | "MO" | "MP" | "MQ" | "MR" | "MS" | "MT" | "MU" | "MV" | "MW" | "MX" | "MY" | "MZ" | "NA" | "NC" | "NE" | "NF" | "NG" | "NI" | "NL" | "NO" | "NP" | "NR" | "NU" | "NZ" | "OM" | "PA" | "PE" | "PF" | "PG" | "PH" | "PK" | "PL" | "PM" | "PN" | "PR" | "PS" | "PT" | "PW" | "PY" | "QA" | "RE" | "RO" | "RS" | "RU" | "RW" | "SA" | "SB" | "SC" | "SD" | "SE" | "SG" | "SH" | "SI" | "SJ" | "SK" | "SL" | "SM" | "SN" | "SO" | "SR" | "SS" | "ST" | "SV" | "SX" | "SY" | "SZ" | "TC" | "TD" | "TF" | "TG" | "TH" | "TJ" | "TK" | "TL" | "TM" | "TN" | "TO" | "TR" | "TT" | "TV" | "TW" | "TZ" | "UA" | "UG" | "UM" | "US" | "UY" | "UZ" | "VA" | "VC" | "VE" | "VG" | "VI" | "VN" | "VU" | "WF" | "WS" | "XK" | "YE" | "YT" | "ZA" | "ZM" | "ZW";
                            currency: string;
                            timeZone: string;
                            /** @enum {string} */
                            distanceUnit: "km" | "mile";
                            /** @enum {string} */
                            taxMode: "rates" | "printed";
                            /** @enum {string} */
                            locale: "en" | "fr" | "de" | "it";
                            /** Format: uuid */
                            memberId: string;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Renames the company, or changes whether it requires single sign-on */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        ssoRequired?: boolean;
                    };
                };
            };
            responses: {
                /** @description The change is made */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": Record<string, never>;
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SSO_NOT_TESTED" | "EMERGENCY_ADMIN_REQUIRED";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/companies/current/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Changes the language of the company, its time zone, or the unit of its distances */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        locale?: "en" | "fr" | "de" | "it";
                        timeZone?: string;
                        /** @enum {string} */
                        distanceUnit?: "km" | "mile";
                    };
                };
            };
            responses: {
                /** @description The change is made */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": Record<string, never>;
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_TIME_ZONE";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the members of the company */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            members: {
                                /** Format: uuid */
                                id: string;
                                /** Format: uuid */
                                userId: string;
                                name: string;
                                email: string;
                                roles: ("employee" | "manager" | "accountant" | "admin")[];
                                emergencyAccess: boolean;
                                /** @enum {string} */
                                origin: "founder" | "invitation" | "sso";
                                hasSecondFactor: boolean;
                                hasPassword: boolean;
                                /** Format: date-time */
                                joinedAt: string;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/members/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Removes a member from the company */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The person is removed. The teams and the people who had them as their manager have no approver now */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            teams: number;
                            people: number;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LAST_ADMIN" | "EMERGENCY_ADMIN_REQUIRED";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Changes the roles or the emergency access of a member, if the roles are still the expected ones */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        roles?: ("employee" | "manager" | "accountant" | "admin")[];
                        expectedRoles?: ("employee" | "manager" | "accountant" | "admin")[];
                        emergencyAccess?: boolean;
                    };
                };
            };
            responses: {
                /** @description The change is made */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": Record<string, never>;
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LAST_ADMIN" | "EMERGENCY_ADMIN_REQUIRED" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "EMERGENCY_NEEDS_PASSWORD";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/invitations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the invitations that can still be accepted */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            invitations: {
                                /** Format: uuid */
                                id: string;
                                email: string;
                                roles: ("employee" | "manager" | "accountant" | "admin")[];
                                teamId: string | null;
                                /** Format: date-time */
                                expiresAt: string;
                                invitedBy: string | null;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Invites an address into the company, and into a team if one is named */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        email: string;
                        roles: ("employee" | "manager" | "accountant" | "admin")[];
                        /** Format: uuid */
                        teamId?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ALREADY_A_MEMBER" | "TOO_MANY_INVITATIONS";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_TEAM";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/invitations/{id}/resend": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sends an invitation again, with a new link */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/invitations/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Cancels an invitation */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/invitations/inspect": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Shows an invitation to the person who has its link */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        companyId: string;
                        token: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            companyName: string;
                            email: string;
                            accountExists: boolean;
                            needsPassword: boolean;
                            team: string | null;
                            approver: string | null;
                        };
                    };
                };
                /** @description Default Response */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVITATION_GONE";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/invitations/password-link": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sends a link to choose a first password to the invited person, whose account has none */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        companyId: string;
                        token: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {boolean} */
                            ok: true;
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PASSWORD_NOT_NEEDED";
                        };
                    };
                };
                /** @description Default Response */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVITATION_GONE";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/invitations/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Accepts an invitation, with a new account or as the person who is signed in */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        companyId: string;
                        token: string;
                        email: string;
                        name?: string;
                        password?: string;
                        /** @enum {string} */
                        locale?: "en" | "fr" | "de" | "it";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string|null} */
                            next: "second-factor-setup" | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SIGN_IN_REQUIRED";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVITATION_FOR_ANOTHER_ADDRESS" | "SSO_SESSION_OTHER_COMPANY";
                        };
                    };
                };
                /** @description Default Response */
                410: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVITATION_GONE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NAME_AND_PASSWORD_REQUIRED" | "WEAK_PASSWORD";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/audit-events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads the activity log, from the newest event to the oldest */
        get: {
            parameters: {
                query?: {
                    before?: number;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            events: {
                                seq: number;
                                /** Format: date-time */
                                occurredAt: string;
                                actorId: string | null;
                                actorName: string | null;
                                actorEmail: string | null;
                                action: string;
                                targetId: string | null;
                                targetName: string | null;
                                targetEmail: string | null;
                                data: {
                                    [key: string]: unknown;
                                };
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/audit-events/check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Checks that no event of the activity log was changed or taken out */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            ok: boolean;
                            brokenAt?: number;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/session/password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Signs in with a password, which opens a session that owes the second factor */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        email: string;
                        password: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            next: "second-factor" | "second-factor-setup";
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CREDENTIALS";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Tells who is signed in, and what the session still owes */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            user: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                email: string;
                                /** @enum {string} */
                                locale: "en" | "fr" | "de" | "it";
                            };
                            /** @enum {string} */
                            method: "password" | "password+totp" | "password+recovery" | "saml" | "oidc";
                            /** @enum {string|null} */
                            next: "second-factor" | "second-factor-setup" | null;
                            /** Format: uuid */
                            ssoCompanyId: string | null;
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNAUTHENTICATED";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/session/sign-out": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Ends this session */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNAUTHENTICATED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/session/sign-out-everywhere": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Ends every session of the person or, from single sign-on, those of the same company */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNAUTHENTICATED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/session/second-factor": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Completes the sign-in with a code of the authenticator app */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        code: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            next: null;
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CODE" | "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/session/recovery-code": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Completes the sign-in with a recovery code, which works once */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        code: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            next: null;
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CODE" | "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/second-factor/setup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Gives a new secret for the authenticator app, in place of one that was not confirmed */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            uri: string;
                            secret: string;
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SECOND_FACTOR_ALREADY_SET";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/second-factor/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Turns the second factor on with a first code, and completes the sign-in */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        code: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            recoveryCodes: string[];
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CODE" | "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SECOND_FACTOR_ALREADY_SET";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/account/recovery-codes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Replaces the recovery codes */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        password: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            recoveryCodes: string[];
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CREDENTIALS" | "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/account/second-factor/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Removes the second factor, which must then be set up again */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        password: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            next: "second-factor-setup";
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CREDENTIALS" | "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/account/password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Changes the password, and ends the other sessions */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        currentPassword: string;
                        newPassword: string;
                    };
                };
            };
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CREDENTIALS" | "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "WEAK_PASSWORD";
                            /** @enum {string} */
                            reason: "too-short" | "too-long" | "is-email";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/account": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Changes the name or the language of the person */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        /** @enum {string} */
                        locale?: "en" | "fr" | "de" | "it";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            user: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                email: string;
                                /** @enum {string} */
                                locale: "en" | "fr" | "de" | "it";
                            };
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PASSWORD_SESSION_REQUIRED";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/account/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the sessions of the person or, from single sign-on, those of the same company */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            sessions: {
                                /** Format: uuid */
                                id: string;
                                /** @enum {string} */
                                method: "password" | "password+totp" | "password+recovery" | "saml" | "oidc";
                                /** Format: date-time */
                                createdAt: string;
                                /** Format: date-time */
                                lastSeenAt: string;
                                current: boolean;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNAUTHENTICATED";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/account/sessions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Ends one of the sessions that the list shows */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNAUTHENTICATED";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/password/forgot": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sends a link to choose a password if the address has an account, or says how it signs in */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        email: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {boolean} */
                            ok: true;
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/password/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sets a new password with the link of an email, and ends every session */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        token: string;
                        password: string;
                    };
                };
            };
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_TOKEN";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "WEAK_PASSWORD";
                            /** @enum {string} */
                            reason: "too-short" | "too-long" | "is-email";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sign-up": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Creates an account that works once its address is confirmed */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name: string;
                        email: string;
                        password: string;
                        /** @enum {string} */
                        locale: "en" | "fr" | "de" | "it";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {boolean} */
                            ok: true;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SETUP_NEEDED";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "WEAK_PASSWORD";
                            /** @enum {string} */
                            reason: "too-short" | "too-long" | "is-email";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/email/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Confirms the address of a new account with the link of an email and the password of the account */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        token: string;
                        password: string;
                    };
                };
            };
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_TOKEN";
                        };
                    };
                };
                /** @description Default Response */
                401: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_CREDENTIALS";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the identity providers of the company */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The providers, from the oldest to the latest */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            providers: {
                                /** Format: uuid */
                                id: string;
                                /** @enum {string} */
                                kind: "saml" | "oidc";
                                name: string;
                                enabled: boolean;
                                autoProvision: boolean;
                                tested: boolean;
                                /** Format: date-time */
                                testedAt: string | null;
                                onlyWayFor: number;
                                domains: {
                                    /** Format: uuid */
                                    id: string;
                                    domain: string;
                                    verified: boolean;
                                    /** @description The TXT record that proves that the company owns the domain */
                                    record: {
                                        name: string;
                                        value: string;
                                    };
                                }[];
                                /** @description What a SAML provider has */
                                saml?: {
                                    idpEntityId: string;
                                    ssoUrl: string;
                                    certificates: {
                                        id: string;
                                        subject: string;
                                        /** Format: date-time */
                                        expiresAt: string;
                                    }[];
                                    /** @enum {string} */
                                    requireSigned: "assertion" | "response" | "both";
                                    emailAttribute: string | null;
                                    nameAttribute: string | null;
                                    entityId: string;
                                    acsUrl: string;
                                    metadataUrl: string;
                                };
                                /** @description What an OpenID Connect provider has */
                                oidc?: {
                                    issuer: string;
                                    clientId: string;
                                    emailClaim: string | null;
                                    redirectUri: string;
                                };
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Adds an identity provider */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {unknown} */
                        kind: "saml";
                        name: string;
                        autoProvision?: boolean;
                        idpEntityId: string;
                        ssoUrl: string;
                        /** @enum {string} */
                        requireSigned?: "assertion" | "response" | "both";
                        emailAttribute?: string | null;
                        nameAttribute?: string | null;
                        certificates: string[];
                    } | {
                        /** @enum {unknown} */
                        kind: "oidc";
                        name: string;
                        autoProvision?: boolean;
                        issuer: string;
                        clientId: string;
                        clientSecret: string;
                        emailClaim?: string | null;
                    };
                };
            };
            responses: {
                /** @description The new provider, which was not tested yet */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            /** @enum {string} */
                            kind: "saml" | "oidc";
                            name: string;
                            enabled: boolean;
                            autoProvision: boolean;
                            tested: boolean;
                            /** Format: date-time */
                            testedAt: string | null;
                            onlyWayFor: number;
                            domains: {
                                /** Format: uuid */
                                id: string;
                                domain: string;
                                verified: boolean;
                                /** @description The TXT record that proves that the company owns the domain */
                                record: {
                                    name: string;
                                    value: string;
                                };
                            }[];
                            /** @description What a SAML provider has */
                            saml?: {
                                idpEntityId: string;
                                ssoUrl: string;
                                certificates: {
                                    id: string;
                                    subject: string;
                                    /** Format: date-time */
                                    expiresAt: string;
                                }[];
                                /** @enum {string} */
                                requireSigned: "assertion" | "response" | "both";
                                emailAttribute: string | null;
                                nameAttribute: string | null;
                                entityId: string;
                                acsUrl: string;
                                metadataUrl: string;
                            };
                            /** @description What an OpenID Connect provider has */
                            oidc?: {
                                issuer: string;
                                clientId: string;
                                emailClaim: string | null;
                                redirectUri: string;
                            };
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "TOO_MANY_PROVIDERS";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CERTIFICATE_INVALID" | "SSO_URL_INVALID" | "OIDC_DISCOVERY_FAILED" | "OIDC_MULTI_TENANT_ISSUER" | "SSO_PRIVATE_ADDRESS";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/providers/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Deletes an identity provider, and ends the sessions that it opened */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The provider is deleted */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SSO_IS_REQUIRED";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Changes an identity provider */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        autoProvision?: boolean;
                        enabled?: boolean;
                        idpEntityId?: string;
                        ssoUrl?: string;
                        /** @enum {string} */
                        requireSigned?: "assertion" | "response" | "both";
                        emailAttribute?: string | null;
                        nameAttribute?: string | null;
                        issuer?: string;
                        clientId?: string;
                        clientSecret?: string;
                        emailClaim?: string | null;
                    };
                };
            };
            responses: {
                /** @description The provider after the change */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            /** @enum {string} */
                            kind: "saml" | "oidc";
                            name: string;
                            enabled: boolean;
                            autoProvision: boolean;
                            tested: boolean;
                            /** Format: date-time */
                            testedAt: string | null;
                            onlyWayFor: number;
                            domains: {
                                /** Format: uuid */
                                id: string;
                                domain: string;
                                verified: boolean;
                                /** @description The TXT record that proves that the company owns the domain */
                                record: {
                                    name: string;
                                    value: string;
                                };
                            }[];
                            /** @description What a SAML provider has */
                            saml?: {
                                idpEntityId: string;
                                ssoUrl: string;
                                certificates: {
                                    id: string;
                                    subject: string;
                                    /** Format: date-time */
                                    expiresAt: string;
                                }[];
                                /** @enum {string} */
                                requireSigned: "assertion" | "response" | "both";
                                emailAttribute: string | null;
                                nameAttribute: string | null;
                                entityId: string;
                                acsUrl: string;
                                metadataUrl: string;
                            };
                            /** @description What an OpenID Connect provider has */
                            oidc?: {
                                issuer: string;
                                clientId: string;
                                emailClaim: string | null;
                                redirectUri: string;
                            };
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PROVIDER_HAS_IDENTITIES" | "SSO_IS_REQUIRED";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SSO_URL_INVALID" | "OIDC_DISCOVERY_FAILED" | "OIDC_MULTI_TENANT_ISSUER" | "SSO_PRIVATE_ADDRESS" | "OIDC_SECRET_REFUSED" | "CLIENT_SECRET_REQUIRED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/sso/providers/{id}/certificates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Adds a certificate beside those that the provider signs with */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        certificate: string;
                    };
                };
            };
            responses: {
                /** @description The new certificate */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            subject: string;
                            /** Format: date-time */
                            expiresAt: string;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "TOO_MANY_CERTIFICATES" | "CERTIFICATE_EXISTS";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CERTIFICATE_INVALID";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/providers/{id}/certificates/{certificateId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Removes a certificate that the provider no longer signs with */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    certificateId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The certificate is removed */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LAST_CERTIFICATE";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/providers/{id}/domains": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Adds a domain whose people may sign in with the provider, once it is verified */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        domain: string;
                    };
                };
            };
            responses: {
                /** @description The domain, and the record to publish */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            domain: string;
                            /** @description The TXT record that proves that the company owns the domain */
                            record: {
                                name: string;
                                value: string;
                            };
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "DOMAIN_INVALID";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/providers/{id}/domains/{domainId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Removes a domain, and ends the sessions of the provider if the domain was verified */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    domainId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The domain is removed */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SSO_IS_REQUIRED";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/providers/{id}/verify-domain": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Looks for the record of a domain in the DNS, which proves that the company owns it */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        domain: string;
                    };
                };
            };
            responses: {
                /** @description The domain is verified */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {boolean} */
                            verified: true;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "DOMAIN_RECORD_NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/providers/{id}/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Starts a test of an identity provider, in which the administrator signs in there */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The address at the identity provider to go to. The cookie of the answer is needed to return */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            url: string;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "OIDC_DISCOVERY_FAILED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/discover": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Finds the identity providers that serve the domain of an address */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        email: string;
                    };
                };
            };
            responses: {
                /** @description The providers, which are none for most addresses */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            providers: {
                                /** Format: uuid */
                                companyId: string;
                                companyName: string;
                                /** Format: uuid */
                                providerId: string;
                                name: string;
                                /** @enum {string} */
                                kind: "saml" | "oidc";
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/{companyId}/{providerId}/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Starts a sign-in at an identity provider */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    companyId: string;
                    providerId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        returnTo?: string;
                        /** @enum {string} */
                        locale?: "en" | "fr" | "de" | "it";
                    };
                };
            };
            responses: {
                /** @description The address at the identity provider to go to. The cookie of the answer is needed to return */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            url: string;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "OIDC_DISCOVERY_FAILED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/{companyId}/{providerId}/oidc/callback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Receives the browser from an OpenID Connect provider, and finishes the sign-in or the test */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    companyId: string;
                    providerId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The session is open, or the test is over: go to the page of the address */
                303: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description The address is not well formed */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/html": string;
                    };
                };
                /** @description The sign-in is refused. The page leads to the sign-in page, with a code of `SsoRefusal` */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/html": string;
                    };
                };
                /** @description Too many requests */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/html": string;
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/{companyId}/{providerId}/saml/metadata": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Describes this service to a SAML provider */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    companyId: string;
                    providerId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The SAML metadata */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/samlmetadata+xml": string;
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/sso/{companyId}/{providerId}/saml/acs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Receives the form of a SAML provider, and finishes the sign-in or the test */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    companyId: string;
                    providerId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        SAMLResponse: string;
                    };
                };
            };
            responses: {
                /** @description The session is open, or the test is over: go to the page of the address */
                303: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description The request or the response is not well formed */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/html": string;
                    };
                };
                /** @description The sign-in is refused. The page leads to the sign-in page, with a code of `SsoRefusal` */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/html": string;
                    };
                };
                /** @description Too many requests */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/html": string;
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/people": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the members with their teams, managers and substitutes */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            people: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                                roles: ("employee" | "manager" | "accountant" | "admin")[];
                                teamId: string | null;
                                managerId: string | null;
                                /** @enum {string|null} */
                                managerFrom: "person" | "team" | null;
                                managerValid: boolean;
                                substitute: {
                                    /** Format: uuid */
                                    userId: string;
                                    /** Format: date */
                                    from: string;
                                    /** Format: date */
                                    until: string;
                                } | null;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/people/approvers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists who can be a manager or a substitute */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            people: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/people/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Tells who the manager and the substitute of the caller are */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            manager: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                            } | null;
                            substitute: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                                /** Format: date */
                                from: string;
                                /** Format: date */
                                until: string;
                            } | null;
                            readingSeen: boolean;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/people/{userId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Gives a member another team or a manager of their own, or takes them away */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    userId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        managerId?: string | null;
                        /** Format: uuid */
                        teamId?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            userId: string;
                            name: string;
                            roles: ("employee" | "manager" | "accountant" | "admin")[];
                            teamId: string | null;
                            managerId: string | null;
                            /** @enum {string|null} */
                            managerFrom: "person" | "team" | null;
                            managerValid: boolean;
                            substitute: {
                                /** Format: uuid */
                                userId: string;
                                /** Format: date */
                                from: string;
                                /** Format: date */
                                until: string;
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MANAGER_NOT_ALLOWED" | "UNKNOWN_TEAM";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/people/me/substitute": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Names who approves for the caller during an absence, or nobody */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        userId: string;
                        /** Format: date */
                        from: string;
                        /** Format: date */
                        until: string;
                    } | null;
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            manager: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                            } | null;
                            substitute: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                                /** Format: date */
                                from: string;
                                /** Format: date */
                                until: string;
                            } | null;
                            readingSeen: boolean;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "SUBSTITUTE_NOT_ALLOWED";
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teams": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the teams that are not archived, with their managers and how many people they have */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            teams: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                manager: {
                                    /** Format: uuid */
                                    userId: string;
                                    name: string;
                                } | null;
                                managerValid: boolean;
                                members: number;
                                newcomers: boolean;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Makes a team, whose manager approves for the people in it */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        name: string;
                        /** Format: uuid */
                        managerId?: string | null;
                        newcomers?: boolean;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            manager: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                            } | null;
                            managerValid: boolean;
                            members: number;
                            newcomers: boolean;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            manager: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                            } | null;
                            managerValid: boolean;
                            members: number;
                            newcomers: boolean;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LIMIT_REACHED" | "ID_ALREADY_USED" | "NAME_TAKEN";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MANAGER_NOT_ALLOWED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teams/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Renames a team, gives it another manager, makes it the one for newcomers, or archives it */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        /** Format: uuid */
                        managerId?: string | null;
                        newcomers?: boolean;
                        archived?: boolean;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            manager: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                            } | null;
                            managerValid: boolean;
                            members: number;
                            newcomers: boolean;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NAME_TAKEN" | "TEAM_NOT_EMPTY";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MANAGER_NOT_ALLOWED";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/teams/{id}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Moves people into a team, from whichever they are in, and takes others out of it */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        add: string[];
                        remove: string[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            manager: {
                                /** Format: uuid */
                                userId: string;
                                name: string;
                            } | null;
                            managerValid: boolean;
                            members: number;
                            newcomers: boolean;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_PERSON";
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/bank-account": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Shows the bank accounts of the caller */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            confirmed: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            pending: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            refused: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                                /** Format: date-time */
                                refusedAt: string;
                            } | null;
                            /** @description A confirmed account that is not paid, since a newer one was refused, until someone says it is right */
                            held: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                        };
                    };
                };
            };
        };
        /**
         * Enters a bank account of the caller, which waits until someone else confirms it
         * @description The account has either `iban` or `national`. Nothing but an IBAN has check digits that can be tested everywhere, so whoever types other numbers is asked for the account number twice.
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        iban?: string;
                        national?: {
                            /** @description Where the bank is */
                            country: string;
                            accountNumber: string;
                            /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                            bankCode?: string;
                            /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                            branchCode?: string;
                            bankName: string;
                            /**
                             * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                             * @enum {string}
                             */
                            accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                        };
                        name: string;
                        address: {
                            street?: string;
                            buildingNumber?: string;
                            postCode: string;
                            town: string;
                            country: string;
                        };
                        password?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            confirmed: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            pending: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            refused: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                                /** Format: date-time */
                                refusedAt: string;
                            } | null;
                            /** @description A confirmed account that is not paid, since a newer one was refused, until someone says it is right */
                            held: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PROOF_NEEDED" | "INVALID_CREDENTIALS" | "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "IBAN_INVALID" | "QR_IBAN" | "IBAN_NEEDED" | "BANK_CODE_INVALID" | "BRANCH_CODE_INVALID" | "ACCOUNT_NUMBER_INVALID" | "ACCOUNT_TYPE_INVALID" | "BANK_NAME_INVALID";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/company-account": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Shows the bank accounts of the company */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            confirmed: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            pending: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            refused: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                                /** Format: date-time */
                                refusedAt: string;
                            } | null;
                            /** @description A confirmed account that is not paid, since a newer one was refused, until someone says it is right */
                            held: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                        };
                    };
                };
            };
        };
        /**
         * Enters a bank account of the company, which waits until someone else confirms it
         * @description The account has either `iban` or `national`. Nothing but an IBAN has check digits that can be tested everywhere, so whoever types other numbers is asked for the account number twice.
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        iban?: string;
                        national?: {
                            /** @description Where the bank is */
                            country: string;
                            accountNumber: string;
                            /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                            bankCode?: string;
                            /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                            branchCode?: string;
                            bankName: string;
                            /**
                             * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                             * @enum {string}
                             */
                            accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                        };
                        name: string;
                        address: {
                            street?: string;
                            buildingNumber?: string;
                            postCode: string;
                            town: string;
                            country: string;
                        };
                        password?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            confirmed: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            pending: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                            refused: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                                /** Format: date-time */
                                refusedAt: string;
                            } | null;
                            /** @description A confirmed account that is not paid, since a newer one was refused, until someone says it is right */
                            held: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** @description The numbers of an account without an IBAN, whole, for whoever entered it. Null for others, and with an IBAN */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PROOF_NEEDED" | "INVALID_CREDENTIALS" | "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "IBAN_INVALID" | "QR_IBAN" | "IBAN_NEEDED" | "BANK_CODE_INVALID" | "BRANCH_CODE_INVALID" | "ACCOUNT_NUMBER_INVALID" | "ACCOUNT_TYPE_INVALID" | "BANK_NAME_INVALID";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/bank-accounts/pending": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the bank accounts that the caller can confirm, with their whole number, or say to be still right */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            accounts: {
                                /** Format: uuid */
                                id: string;
                                person: {
                                    /** Format: uuid */
                                    userId: string;
                                    name: string;
                                    email: string;
                                } | null;
                                /** @description The IBAN. Of an account without one, its numbers in one text, which `national` gives apart */
                                iban: string;
                                /** @description The numbers of an account without an IBAN, whole. Null when it has one */
                                national: {
                                    /** @description Where the bank is */
                                    country: string;
                                    accountNumber: string;
                                    /** @description Such as a routing number, a sort code, a BSB or an IFSC */
                                    bankCode: string;
                                    /** @description In Canada the transit number and in Japan the branch. Empty elsewhere */
                                    branchCode: string;
                                    bankName: string;
                                    /**
                                     * @description What kind of account it is, where the banks ask for it: in Japan (`ordinary`, `current`, `savings`, `other`), South Africa (`current`, `savings`, `transmission`, `other`) and the United States (`checking`, `savings`). A client has to ask for it there
                                     * @enum {string}
                                     */
                                    accountType?: "checking" | "savings" | "ordinary" | "current" | "transmission" | "other";
                                } | null;
                                name: string;
                                address: {
                                    street?: string;
                                    buildingNumber?: string;
                                    postCode: string;
                                    town: string;
                                    country: string;
                                };
                                changed: boolean;
                                previousEnd: string | null;
                                paidEnd: string | null;
                                /** Format: date-time */
                                enteredAt: string;
                            }[];
                            held: {
                                /** Format: uuid */
                                id: string;
                                person: {
                                    /** Format: uuid */
                                    userId: string;
                                    name: string;
                                    email: string;
                                } | null;
                                name: string;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string;
                                /** Format: date-time */
                                heldAt: string;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/bank-accounts/{id}/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Confirms a bank account that waits, which is paid from then on */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        password?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PROOF_NEEDED" | "INVALID_CREDENTIALS" | "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "OWN_BANK_ACCOUNT" | "ALREADY_DECIDED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/bank-accounts/{id}/use-again": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Says that a bank account that is held is still right, which is paid again from then on */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        password?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PROOF_NEEDED" | "INVALID_CREDENTIALS" | "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "OWN_BANK_ACCOUNT" | "ALREADY_DECIDED" | "NEWER_ACCOUNT_WAITS";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/bank-accounts/{id}/refuse": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Refuses a bank account that waits, and holds the one that was confirmed before */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "OWN_BANK_ACCOUNT" | "ALREADY_DECIDED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/accounting-settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads the accounting settings of the company, and what is known of its country */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            country: string;
                            currency: string;
                            /** @description It decides which day it is for the company */
                            timeZone: string;
                            /** @enum {string} */
                            distanceUnit: "km" | "mile";
                            /**
                             * @description How the taxes at home are written down: one on each line by its rate, or as the receipt prints them
                             * @enum {string}
                             */
                            taxMode: "rates" | "printed";
                            vatRegistered: boolean;
                            /** @description Null when neither the company nor the rules of its country say a period: nothing is erased then */
                            retentionYears: number | null;
                            secondApprovalAbove: number | null;
                            secondApproverId: string | null;
                            countryRules: {
                                checked: boolean;
                                retentionYears: number | null;
                                sources: {
                                    topic: string;
                                    url: string;
                                    readOn: string;
                                    confirmed: boolean;
                                }[];
                            };
                            employeesAccount?: string | null;
                            employeesAccountName?: string | null;
                            journal?: string | null;
                            journalName?: string | null;
                            exportFormat?: unknown;
                            siren?: string | null;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Changes the approval and the retention, as an administrator, the accounting, as an accountant, or how taxes are written down, as either */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        secondApprovalAbove?: number | null;
                        /** Format: uuid */
                        secondApproverId?: string | null;
                        retentionYears?: number;
                        /** @enum {string} */
                        taxMode?: "rates" | "printed";
                        vatRegistered?: boolean;
                        employeesAccount?: string | null;
                        employeesAccountName?: string | null;
                        journal?: string | null;
                        journalName?: string | null;
                        exportFormat?: {
                            columns: {
                                header: string;
                                /** @enum {string} */
                                field: "number" | "journal" | "journalName" | "date" | "receiptDate" | "receiptRef" | "text" | "account" | "accountName" | "employeeId" | "employeeName" | "project" | "vatRate" | "debit" | "credit" | "amount" | "currency" | "originalAmount" | "originalCurrency" | "expenseId" | "reportId";
                            }[];
                            /** @enum {string} */
                            delimiter: "," | ";" | "\t";
                            /** @enum {string} */
                            decimal: "." | ",";
                            /** @enum {string} */
                            dates: "YYYY-MM-DD" | "DD.MM.YYYY" | "DD/MM/YYYY" | "YYYYMMDD";
                            /** @enum {string} */
                            amounts: "debit-credit" | "signed";
                            /** @enum {string} */
                            encoding: "utf-8" | "utf-8-bom" | "windows-1252";
                            headerRow: boolean;
                        } | null;
                        siren?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            country: string;
                            currency: string;
                            /** @description It decides which day it is for the company */
                            timeZone: string;
                            /** @enum {string} */
                            distanceUnit: "km" | "mile";
                            /**
                             * @description How the taxes at home are written down: one on each line by its rate, or as the receipt prints them
                             * @enum {string}
                             */
                            taxMode: "rates" | "printed";
                            vatRegistered: boolean;
                            /** @description Null when neither the company nor the rules of its country say a period: nothing is erased then */
                            retentionYears: number | null;
                            secondApprovalAbove: number | null;
                            secondApproverId: string | null;
                            countryRules: {
                                checked: boolean;
                                retentionYears: number | null;
                                sources: {
                                    topic: string;
                                    url: string;
                                    readOn: string;
                                    confirmed: boolean;
                                }[];
                            };
                            employeesAccount?: string | null;
                            employeesAccountName?: string | null;
                            journal?: string | null;
                            journalName?: string | null;
                            exportFormat?: unknown;
                            siren?: string | null;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATES_IN_USE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "APPROVER_NOT_ALLOWED" | "RETENTION_TOO_SHORT";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/categories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the categories, archived ones included, with their accounts for whoever may see them */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            categories: {
                                id: string;
                                name: string;
                                /** @enum {string|null} */
                                kind: "meal" | "hotel" | "train" | "flight" | "taxi" | "public-transport" | "fuel" | "parking" | "toll" | "car-rental" | "office" | "phone" | "software" | "training" | "entertainment" | "gift" | "fee" | "other" | null;
                                needsAttendees: boolean;
                                position: number;
                                archived: boolean;
                                account?: string | null;
                                accountName?: string | null;
                                vatAccount?: string | null;
                                vatAccountName?: string | null;
                                vatRecoveryPercent?: number;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Adds a category */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        name: string;
                        /** @enum {string|null} */
                        kind?: "meal" | "hotel" | "train" | "flight" | "taxi" | "public-transport" | "fuel" | "parking" | "toll" | "car-rental" | "office" | "phone" | "software" | "training" | "entertainment" | "gift" | "fee" | "other" | null;
                        needsAttendees?: boolean;
                        position?: number;
                        account?: string | null;
                        accountName?: string | null;
                        vatAccount?: string | null;
                        vatAccountName?: string | null;
                        vatRecoveryPercent?: number;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LIMIT_REACHED" | "ID_ALREADY_USED" | "NAME_TAKEN";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/categories/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Changes a category, as an administrator, or its accounts and VAT, as an accountant */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        /** @enum {string|null} */
                        kind?: "meal" | "hotel" | "train" | "flight" | "taxi" | "public-transport" | "fuel" | "parking" | "toll" | "car-rental" | "office" | "phone" | "software" | "training" | "entertainment" | "gift" | "fee" | "other" | null;
                        needsAttendees?: boolean;
                        position?: number;
                        account?: string | null;
                        accountName?: string | null;
                        vatAccount?: string | null;
                        vatAccountName?: string | null;
                        vatRecoveryPercent?: number;
                        archived?: boolean;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            name: string;
                            /** @enum {string|null} */
                            kind: "meal" | "hotel" | "train" | "flight" | "taxi" | "public-transport" | "fuel" | "parking" | "toll" | "car-rental" | "office" | "phone" | "software" | "training" | "entertainment" | "gift" | "fee" | "other" | null;
                            needsAttendees: boolean;
                            position: number;
                            archived: boolean;
                            account?: string | null;
                            accountName?: string | null;
                            vatAccount?: string | null;
                            vatAccountName?: string | null;
                            vatRecoveryPercent?: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NAME_TAKEN";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the projects by name, archived ones included */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            projects: {
                                id: string;
                                name: string;
                                code: string | null;
                                archived: boolean;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Adds a project */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        name: string;
                        code?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LIMIT_REACHED" | "ID_ALREADY_USED" | "NAME_TAKEN";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/projects/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Renames a project, changes its code, or archives it */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        code?: string | null;
                        archived?: boolean;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            name: string;
                            code: string | null;
                            archived: boolean;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NAME_TAKEN";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/rules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the spending rules, from the oldest, with their amounts in the currency of the company */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            rules: {
                                id: string;
                                /** @enum {string} */
                                kind: "limit" | "receipt-required" | "max-delay" | "duplicate";
                                categoryId: string | null;
                                amount: number | null;
                                currency: string;
                                days: number | null;
                                /** @enum {string} */
                                level: "warn" | "block";
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Adds a spending rule: one of each kind, and one limit for each category */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        /** @enum {unknown} */
                        kind: "limit";
                        /** @enum {string} */
                        level: "warn" | "block";
                        /** Format: uuid */
                        categoryId: string;
                        amount: number;
                    } | {
                        /** Format: uuid */
                        id: string;
                        /** @enum {unknown} */
                        kind: "receipt-required";
                        /** @enum {string} */
                        level: "warn" | "block";
                        amount: number;
                    } | {
                        /** Format: uuid */
                        id: string;
                        /** @enum {unknown} */
                        kind: "max-delay";
                        /** @enum {string} */
                        level: "warn" | "block";
                        days: number;
                    } | {
                        /** Format: uuid */
                        id: string;
                        /** @enum {unknown} */
                        kind: "duplicate";
                        /** @enum {string} */
                        level: "warn" | "block";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "RULE_EXISTS";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_CATEGORY";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/rules/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Removes a rule, if it is still the expected one */
        delete: {
            parameters: {
                query?: {
                    expectedAmount?: number;
                    expectedDays?: number;
                    expectedLevel?: "warn" | "block";
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Changes the amount, the days or the level of a rule, if it is still the expected one. Its kind and its category stay */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        amount?: number;
                        days?: number;
                        /** @enum {string} */
                        level?: "warn" | "block";
                        expectedAmount?: number;
                        expectedDays?: number;
                        /** @enum {string} */
                        expectedLevel?: "warn" | "block";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            /** @enum {string} */
                            kind: "limit" | "receipt-required" | "max-delay" | "duplicate";
                            categoryId: string | null;
                            amount: number | null;
                            currency: string;
                            days: number | null;
                            /** @enum {string} */
                            level: "warn" | "block";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/vat-rates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads the VAT rates of a day: those of the country, null when they are not known, and its own */
        get: {
            parameters: {
                query: {
                    day: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            country: {
                                standard: number;
                                reduced: number[];
                            } | null;
                            own: {
                                id: string;
                                rate: number;
                                label: string;
                                from: string;
                                until: string | null;
                            }[];
                            ownOnOtherDays: {
                                id: string;
                                rate: number;
                                label: string;
                                from: string;
                                until: string | null;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Adds a VAT rate of the company, beside those of its country, from a day and up to another if any */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        rate: number;
                        label: string;
                        /** Format: date */
                        from: string;
                        /** Format: date */
                        until?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "RATE_EXISTS";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/vat-rates/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Removes a VAT rate of the company */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/setting-changes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists who changed which setting, when, from what and to what, from the latest change. A person who joined the company in a team is among the changes of the teams */
        get: {
            parameters: {
                query?: {
                    area?: "approval" | "retention" | "accounts" | "category" | "project" | "rule" | "vat-rate" | "mileage-rate" | "team" | "manager" | "substitute" | "reading" | "bank-account" | "maps";
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            changes: {
                                id: string;
                                actor: {
                                    userId: string;
                                    name: string;
                                };
                                at: string;
                                /** @enum {string} */
                                area: "approval" | "retention" | "accounts" | "category" | "project" | "rule" | "vat-rate" | "mileage-rate" | "team" | "manager" | "substitute" | "reading" | "bank-account" | "maps";
                                targetId: string | null;
                                before: unknown;
                                after: unknown;
                            }[];
                            next: string | null;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads the expense policy: the rules for everybody, and what the team of the person has instead */
        get: {
            parameters: {
                query?: {
                    /** @description That of the names. Without it, the one of the account */
                    language?: "en" | "fr" | "de" | "it";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description Whether the company has a policy. Without one, some rules can be in force */
                            isSet: boolean;
                            /**
                             * Format: date
                             * @description The day of the last change
                             */
                            changedOn: string | null;
                            /** @description That of the company. Every amount is in its smallest unit */
                            currency: string;
                            /** @description What counts for everybody. Whoever may not change it does not see what a rule that is off says */
                            rules: {
                                meals: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    /** @description For one person. The line without a country is for everywhere, and counts where a country has no amount. A country whose four amounts are null is not kept */
                                    amounts: {
                                        country: string | null;
                                        breakfast: number | null;
                                        lunch: number | null;
                                        dinner: number | null;
                                        day: number | null;
                                    }[];
                                };
                                guests: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    /** @description For each person at the table */
                                    amount: number | null;
                                };
                                hotels: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                };
                                hotelBooking: {
                                    /**
                                     * @description It is only read. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | null;
                                    days: number | null;
                                };
                                shortFlight: {
                                    /**
                                     * @description It never blocks: the ticket is bought. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | null;
                                    days: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                };
                                longFlight: {
                                    /**
                                     * @description It never blocks: the ticket is bought. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | null;
                                    days: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                };
                                /** @description A flight is long above this distance in a straight line. Within Europe it never is */
                                longFlightFromKm: number;
                                /** @description Where the company is */
                                city: {
                                    country: string;
                                    city: string;
                                    /** @description The number of the city in the list of cities. Null for one that was typed */
                                    cityId: number | null;
                                } | null;
                                train: {
                                    /**
                                     * @description It is only read. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | null;
                                    /** @enum {string|null} */
                                    travelClass: "second" | "first" | null;
                                };
                                limits: {
                                    /** Format: uuid */
                                    categoryId: string;
                                    /** @enum {string} */
                                    unit: "expense" | "person" | "day" | "month" | "year";
                                    amount: number;
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                }[];
                                receipt: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    above: number | null;
                                };
                                delay: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    days: number | null;
                                };
                                duplicate: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                };
                                neverPaid: string[];
                                words: string | null;
                            };
                            /** @description The amount for a night everywhere else, and how many places have one of their own */
                            nights: {
                                elsewhere: number | null;
                                places: number;
                            };
                            categories: {
                                id: string;
                                name: string;
                                archived: boolean;
                            }[];
                            /** @description What the team of the person has in place of the rules */
                            team: {
                                id: string;
                                name: string;
                                exceptions: {
                                    id: string;
                                    teamId: string;
                                    /** @enum {string} */
                                    subject: "breakfast" | "lunch" | "dinner" | "day" | "guests" | "night" | "limit" | "short-flight" | "long-flight";
                                    country: string | null;
                                    city: string | null;
                                    cityId: number | null;
                                    categoryId: string | null;
                                    /** @enum {string|null} */
                                    unit: "expense" | "person" | "day" | "month" | "year" | null;
                                    amount: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                }[];
                            } | null;
                            /** @description The city of the company, in the language of the person */
                            from: string | null;
                            /**
                             * @description In which the company writes distances
                             * @enum {string}
                             */
                            distanceUnit: "km" | "mile";
                            /** @description The names of those who can help where a rule blocks. Null when none does */
                            ask: {
                                manager: string | null;
                                administrators: string[];
                            } | null;
                            /** @description For whoever may change the policy */
                            version?: number;
                            /** @description The same of every team, for whoever may change the policy and for accounting */
                            teams?: {
                                id: string;
                                name: string;
                                exceptions: {
                                    id: string;
                                    teamId: string;
                                    /** @enum {string} */
                                    subject: "breakfast" | "lunch" | "dinner" | "day" | "guests" | "night" | "limit" | "short-flight" | "long-flight";
                                    country: string | null;
                                    city: string | null;
                                    cityId: number | null;
                                    categoryId: string | null;
                                    /** @enum {string|null} */
                                    unit: "expense" | "person" | "day" | "month" | "year" | null;
                                    amount: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                }[];
                            }[];
                        };
                    };
                };
            };
        };
        /** Saves the whole policy, but for the amounts of hotel nights and of teams, if it is still the one that was seen. What a team has in place of a limit goes with the limit. A country without any amount for a meal is left out */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @description The one that was read with the sheet. When it is not the current one, somebody changed the policy or one of its rules meanwhile. It can be above zero before there is a policy */
                        version: number;
                        meals: {
                            /**
                             * @description Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | "block" | null;
                            /** @description For one person. The line without a country is for everywhere, and counts where a country has no amount. A country whose four amounts are null is not kept */
                            amounts: {
                                country: string | null;
                                /** @description A whole number from 0 to 10000000000000. Any other is refused with 422 and its place or its rule */
                                breakfast: number | null;
                                /** @description A whole number from 0 to 10000000000000. Any other is refused with 422 and its place or its rule */
                                lunch: number | null;
                                /** @description A whole number from 0 to 10000000000000. Any other is refused with 422 and its place or its rule */
                                dinner: number | null;
                                /** @description A whole number from 0 to 10000000000000. Any other is refused with 422 and its place or its rule */
                                day: number | null;
                            }[];
                        };
                        guests: {
                            /**
                             * @description Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | "block" | null;
                            /** @description For each person at the table */
                            amount: number | null;
                        };
                        hotels: {
                            /**
                             * @description Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | "block" | null;
                        };
                        hotelBooking: {
                            /**
                             * @description It is only read. Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | null;
                            days: number | null;
                        };
                        shortFlight: {
                            /**
                             * @description It never blocks: the ticket is bought. Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | null;
                            days: number | null;
                            /** @enum {string|null} */
                            travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                        };
                        longFlight: {
                            /**
                             * @description It never blocks: the ticket is bought. Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | null;
                            days: number | null;
                            /** @enum {string|null} */
                            travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                        };
                        /** @description A flight is long above this distance in a straight line. Within Europe it never is */
                        longFlightFromKm: number;
                        /** @description Where the company is */
                        city: {
                            country: string;
                            city: string;
                            /** @description The number of the city in the list of cities. Null for one that was typed */
                            cityId: number | null;
                        } | null;
                        train: {
                            /**
                             * @description It is only read. Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | null;
                            /** @enum {string|null} */
                            travelClass: "second" | "first" | null;
                        };
                        limits: {
                            /** Format: uuid */
                            categoryId: string;
                            /** @enum {string} */
                            unit: "expense" | "person" | "day" | "month" | "year";
                            /** @description A whole number from 0 to 10000000000000, also when the limit is off. Null and any other number are refused with 422 and the category. Leave out a limit that has no amount yet */
                            amount: number | null;
                            /**
                             * @description Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | "block" | null;
                        }[];
                        receipt: {
                            /**
                             * @description Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | "block" | null;
                            /** @description A whole number from 0 to 10000000000000. Any other is refused with 422 and its place or its rule */
                            above: number | null;
                        };
                        delay: {
                            /**
                             * @description Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | "block" | null;
                            days: number | null;
                        };
                        duplicate: {
                            /**
                             * @description Null when the rule is off
                             * @enum {string|null}
                             */
                            level: "inform" | "warn" | "block" | null;
                        };
                        neverPaid: string[];
                        words: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description Whether the company has a policy. Without one, some rules can be in force */
                            isSet: boolean;
                            /**
                             * Format: date
                             * @description The day of the last change
                             */
                            changedOn: string | null;
                            /** @description That of the company. Every amount is in its smallest unit */
                            currency: string;
                            /** @description What counts for everybody. Whoever may not change it does not see what a rule that is off says */
                            rules: {
                                meals: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    /** @description For one person. The line without a country is for everywhere, and counts where a country has no amount. A country whose four amounts are null is not kept */
                                    amounts: {
                                        country: string | null;
                                        breakfast: number | null;
                                        lunch: number | null;
                                        dinner: number | null;
                                        day: number | null;
                                    }[];
                                };
                                guests: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    /** @description For each person at the table */
                                    amount: number | null;
                                };
                                hotels: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                };
                                hotelBooking: {
                                    /**
                                     * @description It is only read. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | null;
                                    days: number | null;
                                };
                                shortFlight: {
                                    /**
                                     * @description It never blocks: the ticket is bought. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | null;
                                    days: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                };
                                longFlight: {
                                    /**
                                     * @description It never blocks: the ticket is bought. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | null;
                                    days: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                };
                                /** @description A flight is long above this distance in a straight line. Within Europe it never is */
                                longFlightFromKm: number;
                                /** @description Where the company is */
                                city: {
                                    country: string;
                                    city: string;
                                    /** @description The number of the city in the list of cities. Null for one that was typed */
                                    cityId: number | null;
                                } | null;
                                train: {
                                    /**
                                     * @description It is only read. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | null;
                                    /** @enum {string|null} */
                                    travelClass: "second" | "first" | null;
                                };
                                limits: {
                                    /** Format: uuid */
                                    categoryId: string;
                                    /** @enum {string} */
                                    unit: "expense" | "person" | "day" | "month" | "year";
                                    amount: number;
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                }[];
                                receipt: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    above: number | null;
                                };
                                delay: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    days: number | null;
                                };
                                duplicate: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                };
                                neverPaid: string[];
                                words: string | null;
                            };
                            /** @description The amount for a night everywhere else, and how many places have one of their own */
                            nights: {
                                elsewhere: number | null;
                                places: number;
                            };
                            categories: {
                                id: string;
                                name: string;
                                archived: boolean;
                            }[];
                            /** @description What the team of the person has in place of the rules */
                            team: {
                                id: string;
                                name: string;
                                exceptions: {
                                    id: string;
                                    teamId: string;
                                    /** @enum {string} */
                                    subject: "breakfast" | "lunch" | "dinner" | "day" | "guests" | "night" | "limit" | "short-flight" | "long-flight";
                                    country: string | null;
                                    city: string | null;
                                    cityId: number | null;
                                    categoryId: string | null;
                                    /** @enum {string|null} */
                                    unit: "expense" | "person" | "day" | "month" | "year" | null;
                                    amount: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                }[];
                            } | null;
                            /** @description The city of the company, in the language of the person */
                            from: string | null;
                            /**
                             * @description In which the company writes distances
                             * @enum {string}
                             */
                            distanceUnit: "km" | "mile";
                            /** @description The names of those who can help where a rule blocks. Null when none does */
                            ask: {
                                manager: string | null;
                                administrators: string[];
                            } | null;
                            /** @description For whoever may change the policy */
                            version?: number;
                            /** @description The same of every team, for whoever may change the policy and for accounting */
                            teams?: {
                                id: string;
                                name: string;
                                exceptions: {
                                    id: string;
                                    teamId: string;
                                    /** @enum {string} */
                                    subject: "breakfast" | "lunch" | "dinner" | "day" | "guests" | "night" | "limit" | "short-flight" | "long-flight";
                                    country: string | null;
                                    city: string | null;
                                    cityId: number | null;
                                    categoryId: string | null;
                                    /** @enum {string|null} */
                                    unit: "expense" | "person" | "day" | "month" | "year" | null;
                                    amount: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                }[];
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_CATEGORY" | "UNKNOWN_COUNTRY" | "LIMIT_TWICE" | "RULE_INCOMPLETE" | "AMOUNT_INVALID" | "PLACE_INVALID" | "PLACE_TWICE";
                            /** @description Which of the values are meant: codes, ids, names of cities or of rules, or `everywhere` */
                            what?: string[];
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/places": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the amounts for a night in a hotel: everywhere else first, then by country. Whoever may not change them sees none while the rule is off */
        get: {
            parameters: {
                query?: {
                    /** @description That of the names. Without it, the one of the account */
                    language?: "en" | "fr" | "de" | "it";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            currency: string;
                            places: {
                                id: string;
                                country: string | null;
                                city: string | null;
                                cityId: number | null;
                                amount: number;
                                /**
                                 * @description The region of the official list that the city is in. Its cities have one amount there
                                 * @enum {string}
                                 */
                                region?: "paris-region" | "canary-islands";
                            }[];
                        };
                    };
                };
            };
        };
        /** Takes a whole list of places with their amounts, if each is still as it was seen. Those that are not in it stay */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /**
                         * @description What happens to a place that is there already: it keeps its amount, or gets that of the list
                         * @enum {string}
                         */
                        mode: "add" | "replace";
                        places: {
                            /** @description Its code of two letters. Null for everywhere else */
                            country: string | null;
                            city: string | null;
                            /** @description The number of the city in the list of cities. Null for one that was typed */
                            cityId: number | null;
                            /** @description A whole number from 0 to 10000000000000. Any other is refused with 422 and its place or its rule */
                            amount: number;
                            /** @description The amount that was seen there, and null where there was none. When another one is there now, nothing of the list is taken. Without it, nobody compares */
                            expectedAmount?: number | null;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description How many are new */
                            added: number;
                            /** @description How many have another amount now */
                            changed: number;
                            /** @description How many are as before */
                            unchanged: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE" | "LIMIT_REACHED";
                            /** @description Which of the values are meant: codes, ids, names of cities or of rules, or `everywhere` */
                            what?: string[];
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_COUNTRY" | "AMOUNT_INVALID" | "PLACE_INVALID" | "PLACE_TWICE";
                            /** @description Which of the values are meant: codes, ids, names of cities or of rules, or `everywhere` */
                            what?: string[];
                        };
                    };
                };
            };
        };
        /** Adds an amount for a night: for a city, for a whole country, or without both for everywhere else */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        country: string | null;
                        city: string | null;
                        /** @description The number of the city in the list of cities. Null for one that was typed */
                        cityId: number | null;
                        amount: number;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "PLACE_EXISTS" | "LIMIT_REACHED";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_COUNTRY";
                            /** @description Which of the values are meant: codes, ids, names of cities or of rules, or `everywhere` */
                            what?: string[];
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/places/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Removes a place, if its amount is still the expected one. That of its country or of everywhere counts then */
        delete: {
            parameters: {
                query?: {
                    expectedAmount?: number;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Changes the amount of a place, if it is still the expected one */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        amount: number;
                        expectedAmount?: number;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            country: string | null;
                            city: string | null;
                            cityId: number | null;
                            amount: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/policy/example": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Gives a whole policy to start from, in the currency of the company. Nothing of it is stored */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            currency: string;
                            rules: {
                                meals: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    /** @description For one person. The line without a country is for everywhere, and counts where a country has no amount. A country whose four amounts are null is not kept */
                                    amounts: {
                                        country: string | null;
                                        breakfast: number | null;
                                        lunch: number | null;
                                        dinner: number | null;
                                        day: number | null;
                                    }[];
                                };
                                guests: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    /** @description For each person at the table */
                                    amount: number | null;
                                };
                                hotels: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                };
                                hotelBooking: {
                                    /**
                                     * @description It is only read. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | null;
                                    days: number | null;
                                };
                                shortFlight: {
                                    /**
                                     * @description It never blocks: the ticket is bought. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | null;
                                    days: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                };
                                longFlight: {
                                    /**
                                     * @description It never blocks: the ticket is bought. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | null;
                                    days: number | null;
                                    /** @enum {string|null} */
                                    travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                };
                                /** @description A flight is long above this distance in a straight line. Within Europe it never is */
                                longFlightFromKm: number;
                                /** @description Where the company is */
                                city: {
                                    country: string;
                                    city: string;
                                    /** @description The number of the city in the list of cities. Null for one that was typed */
                                    cityId: number | null;
                                } | null;
                                train: {
                                    /**
                                     * @description It is only read. Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | null;
                                    /** @enum {string|null} */
                                    travelClass: "second" | "first" | null;
                                };
                                limits: {
                                    /** Format: uuid */
                                    categoryId: string;
                                    /** @enum {string} */
                                    unit: "expense" | "person" | "day" | "month" | "year";
                                    amount: number;
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                }[];
                                receipt: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    above: number | null;
                                };
                                delay: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                    days: number | null;
                                };
                                duplicate: {
                                    /**
                                     * @description Null when the rule is off
                                     * @enum {string|null}
                                     */
                                    level: "inform" | "warn" | "block" | null;
                                };
                                neverPaid: string[];
                                words: string | null;
                            };
                            nights: {
                                elsewhere: number | null;
                            };
                            /** @description Where the amounts for meals come from. Null without an exchange rate: there are none then */
                            meals: {
                                /** @description The one whose amounts these are */
                                country: string;
                                isConverted: boolean;
                                source: {
                                    publisher: string;
                                    title: string;
                                    reference: string | null;
                                    /** Format: date */
                                    date: string;
                                    /** Format: date */
                                    validFrom: string | null;
                                    url: string;
                                };
                                /** @description By what an amount for a day was split into meals */
                                splitBy: {
                                    publisher: string;
                                    title: string;
                                    reference: string | null;
                                    /** Format: date */
                                    date: string;
                                    /** Format: date */
                                    validFrom: string | null;
                                    url: string;
                                } | null;
                            } | null;
                            /** @description Where the amount for a night comes from. Null: it is a round number */
                            nightsFrom: {
                                publisher: string;
                                title: string;
                                reference: string | null;
                                /** Format: date */
                                date: string;
                                /** Format: date */
                                validFrom: string | null;
                                url: string;
                            } | null;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/places/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Finds the places that the lines of a spreadsheet name, and changes nothing */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /**
                         * @description The one in which cities are named
                         * @enum {string}
                         */
                        language: "en" | "fr" | "de" | "it";
                        /** @description A country by its name in one of the four languages or by its code. An empty city is the whole country */
                        lines: {
                            city: string;
                            country: string;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            lines: {
                                /**
                                 * @description Why the line is no place: one of its parts, or a line before it that is about the same place
                                 * @enum {string|null}
                                 */
                                problem: "country" | "city" | "twice" | null;
                                country: string | null;
                                city: string | null;
                                /** @description Null for a city that the list of cities does not have */
                                cityId: number | null;
                                /** @description The amount that the company has there */
                                current: number | null;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/places/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Removes many places at once, if the amount of each is still the expected one */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        places: {
                            /** Format: uuid */
                            id: string;
                            expectedAmount: number;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description How many were there */
                            removed: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/official-nights": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Gives the amounts for hotel nights that the German Finance Ministry publishes for tax purposes, in the currency of the company and beside what it has */
        get: {
            parameters: {
                query: {
                    /** @description The one in which cities are named */
                    language: "en" | "fr" | "de" | "it";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            source: {
                                publisher: string;
                                title: string;
                                reference: string | null;
                                /** Format: date */
                                date: string;
                                /** Format: date */
                                validFrom: string | null;
                                url: string;
                            };
                            currency: string;
                            rate: {
                                /** @description What a euro is worth in the currency of the company */
                                rate: string;
                                /** Format: date */
                                day: string;
                                /** @enum {string} */
                                source: "same" | "ecb" | "ec-monthly";
                            };
                            nights: {
                                country: string;
                                city: string | null;
                                cityId: number | null;
                                /**
                                 * @description The region of the official list that the city is in. Its cities have one amount there
                                 * @enum {string|null}
                                 */
                                region: "paris-region" | "canary-islands" | null;
                                /** @description In cents, as it was published */
                                euros: number;
                                /** @description In the currency of the company, rounded */
                                amount: number;
                                /** @description The amount that the company has for this place */
                                current: number | null;
                                /** @description Whether the company has an amount that counts there: for the place, or for its whole country */
                                isCovered: boolean;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_UNKNOWN";
                        };
                    };
                };
            };
        };
        put?: never;
        /** Takes these amounts over, if the exchange rate is still the one that was seen */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /**
                         * @description Only where the company has no amount that counts, or also in place of its amounts
                         * @enum {string}
                         */
                        mode: "add" | "replace";
                        /**
                         * @description The one in which cities are named
                         * @enum {string}
                         */
                        language: "en" | "fr" | "de" | "it";
                        /** @description The one that was read with the list */
                        rate: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description How many are new */
                            added: number;
                            /** @description How many have another amount now */
                            changed: number;
                            /** @description How many are as before */
                            unchanged: number;
                            /** @description The places that are new or have another amount now, by which this can be undone */
                            taken: {
                                id: string;
                                /** @description The amount that was there. Null for a place that is new */
                                before: number | null;
                                amount: number;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_UNKNOWN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE" | "LIMIT_REACHED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/official-nights/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Undoes that, but for the places that somebody changed or removed since */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @description As they were answered when the list was taken over */
                        places: {
                            /** Format: uuid */
                            id: string;
                            /** @description The amount that was there. Null for a place that is new */
                            before: number | null;
                            amount: number;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description How many are as before the list */
                            undone: number;
                            /** @description How many stay, because somebody changed or removed them since */
                            left: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/exceptions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Gives a team an amount or a class of its own in place of a rule. The level stays as for everybody */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        /** Format: uuid */
                        teamId: string;
                        /** @enum {string} */
                        subject: "breakfast" | "lunch" | "dinner" | "day";
                        amount: number;
                        country?: string | null;
                    } | {
                        /** Format: uuid */
                        id: string;
                        /** Format: uuid */
                        teamId: string;
                        /** @enum {string} */
                        subject: "guests";
                        amount: number;
                    } | {
                        /** Format: uuid */
                        id: string;
                        /** Format: uuid */
                        teamId: string;
                        /** @enum {string} */
                        subject: "night";
                        country: string | null;
                        city: string | null;
                        /** @description The number of the city in the list of cities. Null for one that was typed */
                        cityId: number | null;
                        amount: number;
                    } | {
                        /** Format: uuid */
                        id: string;
                        /** Format: uuid */
                        teamId: string;
                        /** @enum {string} */
                        subject: "limit";
                        /** Format: uuid */
                        categoryId: string;
                        /** @enum {string} */
                        unit: "expense" | "person" | "day" | "month" | "year";
                        amount: number;
                    } | {
                        /** Format: uuid */
                        id: string;
                        /** Format: uuid */
                        teamId: string;
                        /** @enum {string} */
                        subject: "short-flight" | "long-flight";
                        /** @enum {string} */
                        travelClass: "economy" | "premium-economy" | "business" | "first";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "EXCEPTION_EXISTS" | "LIMIT_REACHED";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_TEAM" | "UNKNOWN_COUNTRY" | "UNKNOWN_CATEGORY" | "UNKNOWN_LIMIT";
                            /** @description Which of the values are meant: codes, ids, names of cities or of rules, or `everywhere` */
                            what?: string[];
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/exceptions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Makes a rule for a team the same as for everybody again, if the exception is still the expected one */
        delete: {
            parameters: {
                query?: {
                    expectedAmount?: number;
                    expectedClass?: "economy" | "premium-economy" | "business" | "first";
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Changes the amount or the class of a team, if it is still the expected one */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        amount?: number;
                        /** @enum {string} */
                        travelClass?: "economy" | "premium-economy" | "business" | "first";
                        expectedAmount?: number;
                        /** @enum {string} */
                        expectedClass?: "economy" | "premium-economy" | "business" | "first";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            teamId: string;
                            /** @enum {string} */
                            subject: "breakfast" | "lunch" | "dinner" | "day" | "guests" | "night" | "limit" | "short-flight" | "long-flight";
                            country: string | null;
                            city: string | null;
                            cityId: number | null;
                            categoryId: string | null;
                            /** @enum {string|null} */
                            unit: "expense" | "person" | "day" | "month" | "year" | null;
                            amount: number | null;
                            /** @enum {string|null} */
                            travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/places": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Finds cities and countries by their name in any language, each with what a night may cost there
         * @description Without a text, the places that the policy of the company names, at most eight, the nearest first. Nothing is stored of what was looked for.
         */
        get: {
            parameters: {
                query?: {
                    q?: string;
                    /** @description That of the names. Without it, the one of the account */
                    language?: "en" | "fr" | "de" | "it";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            currency: string;
                            places: {
                                /** @description Its code of two letters */
                                country: string;
                                countryName: string;
                                /** @description Null for a whole country */
                                city: string | null;
                                /** @description Null for a country, and for a town that is in no list */
                                cityId: number | null;
                                /** @description In English, where the country has another city of that name */
                                region: string | null;
                                /** @description What a night may cost there. Null when nothing says it */
                                night: number | null;
                            }[];
                            /** @description The same for every place that the policy does not name */
                            elsewhere: number | null;
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/policy/trip": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Tells what one may spend on a trip, and when to book it, by the policy as it counts for the person
         * @description For a city of `/api/places`, a whole country, or a town that the company wrote. Without a place, for every place that the policy does not name. What is off is null or not there. Nothing is stored of what was asked.
         */
        get: {
            parameters: {
                query?: {
                    /** @description Its number. Without a country */
                    city?: number;
                    country?: string;
                    /** @description One that the policy names and that has no number. With its country */
                    town?: string;
                    leavesOn?: string;
                    /** @description That of the names. Without it, the one of the account */
                    language?: "en" | "fr" | "de" | "it";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description Whether the company has a policy */
                            isSet: boolean;
                            /** @description That of the company. Every amount is in its smallest unit */
                            currency: string;
                            /** @description Null for everywhere else. The distance is a straight line from the city of the company */
                            place: {
                                /** @description Its code of two letters */
                                country: string;
                                countryName: string;
                                /** @description Null for a whole country */
                                city: string | null;
                                /** @description Null for a country, and for a town that is in no list */
                                cityId: number | null;
                                /** @description In English, where the country has another city of that name */
                                region: string | null;
                                distanceKm: number | null;
                            } | null;
                            /** @description The city of the company, in the language of the person */
                            from: string | null;
                            /**
                             * @description In which the company writes distances
                             * @enum {string}
                             */
                            distanceUnit: "km" | "mile";
                            /** @description The name of the team of the person */
                            team: string | null;
                            /** @description Whether it is the city of the company */
                            isHome: boolean;
                            /** @description A night in a hotel */
                            night: {
                                /** @enum {string} */
                                level: "inform" | "warn" | "block";
                                /** @description Null when the place has none */
                                amount: number | null;
                                /** @enum {string|null} */
                                by: "city" | "country" | "everywhere" | null;
                                /** @description Whether it is that of the team, in place of the one for everybody */
                                isOfTeam: boolean;
                                /** @description About the same in the money of the place, by the last official rate */
                                about: {
                                    amount: number;
                                    currency: string;
                                    rate: string;
                                    /** Format: date */
                                    day: string;
                                    /** @enum {string} */
                                    source: "ecb" | "ec-monthly";
                                } | null;
                            } | null;
                            /** @description How many days before the first night to book the hotel */
                            hotelDays: number | null;
                            /** @description For a trip within the country */
                            train: {
                                /** @enum {string|null} */
                                travelClass: "second" | "first" | null;
                            } | null;
                            /** @description Both the short and the long one when nobody knows how far it is */
                            flights: {
                                /** @enum {string} */
                                length: "short" | "long";
                                /** @enum {string} */
                                level: "inform" | "warn";
                                /** @description How many days before the departure to book */
                                days: number | null;
                                /** @enum {string|null} */
                                travelClass: "economy" | "premium-economy" | "business" | "first" | null;
                                /** @description Whether it is that of the team, in place of the one for everybody */
                                isOfTeam: boolean;
                                /**
                                 * Format: date
                                 * @description The last day to book, for the departure that was asked for
                                 */
                                lastDay: string | null;
                                hasPassed: boolean | null;
                            }[];
                            /** @description For one person */
                            meals: {
                                /** @enum {string} */
                                level: "inform" | "warn" | "block";
                                breakfast: {
                                    amount: number;
                                    /** @enum {string} */
                                    by: "city" | "country" | "everywhere";
                                    /** @description Whether it is that of the team, in place of the one for everybody */
                                    isOfTeam: boolean;
                                } | null;
                                lunch: {
                                    amount: number;
                                    /** @enum {string} */
                                    by: "city" | "country" | "everywhere";
                                    /** @description Whether it is that of the team, in place of the one for everybody */
                                    isOfTeam: boolean;
                                } | null;
                                dinner: {
                                    amount: number;
                                    /** @enum {string} */
                                    by: "city" | "country" | "everywhere";
                                    /** @description Whether it is that of the team, in place of the one for everybody */
                                    isOfTeam: boolean;
                                } | null;
                                day: {
                                    amount: number;
                                    /** @enum {string} */
                                    by: "city" | "country" | "everywhere";
                                    /** @description Whether it is that of the team, in place of the one for everybody */
                                    isOfTeam: boolean;
                                } | null;
                            } | null;
                            /** @description The names of those who can help where a rule blocks. Null when none does */
                            ask: {
                                manager: string | null;
                                administrators: string[];
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_PLACE";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/receipts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Sends a receipt
         * @description The body is the file itself: a JPEG, a PNG, a WebP or a PDF of at most 20 MB. Sending the same file again under the same id answers the same receipt. A person sends at most 10 files at once, each within five minutes.
         */
        post: {
            parameters: {
                query: {
                    /** @description Made by the client */
                    id: string;
                    /** @description The name of the file. It is kept without its extension, which becomes that of the type of the file */
                    name: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The receipt was there already */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            /** @description Another receipt of the caller that is the same file */
                            sameFileAs: string | null;
                        };
                    };
                };
                /** @description The receipt is stored */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            /** @description Another receipt of the caller that is the same file */
                            sameFileAs: string | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "TOO_MANY_LOOSE_RECEIPTS";
                        };
                    };
                };
                /** @description Default Response */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "BODY_TOO_LARGE";
                        };
                    };
                };
                /** @description Default Response */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "HEIC_NOT_SUPPORTED" | "UNSUPPORTED_MEDIA_TYPE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FILE_EMPTY";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
                /** @description Default Response */
                507: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "STORAGE_FULL" | "COMPANY_STORAGE_FULL";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/receipts/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads a receipt */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The receipt, without its files */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            size: number;
                            /** @description In hexadecimal, of the file as it was sent */
                            sha256: string;
                            /** Format: date-time */
                            receivedAt: string;
                            preview: {
                                /** @enum {string} */
                                state: "pending" | "ready" | "failed";
                                error: string | null;
                                pages: {
                                    width: number;
                                    height: number;
                                }[];
                                /** @description Pages after the first 20 are counted, not shown */
                                pageCount: number | null;
                            };
                            reading: {
                                /** @enum {string} */
                                state: "waiting" | "running" | "done" | "failed";
                                reason: string | null;
                                fields: {
                                    [key: string]: unknown;
                                } | null;
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** Deletes a receipt of the caller that was never submitted */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The receipt is deleted */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RECEIPT_LOCKED";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/receipts/{id}/pages/{page}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Shows a page of a receipt */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                    page: number;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The page as a picture */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/webp": string;
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/receipts/{id}/original": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Downloads the file as it was sent */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The file, as an attachment */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/exchange-rates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** What one unit of a currency was officially worth on a day, in the currency of the company */
        get: {
            parameters: {
                query: {
                    currency: string;
                    day: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The rate, the day that it was published for and who published it */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            rate: string;
                            /** Format: date */
                            day: string;
                            /** @enum {string} */
                            source: "same" | "ecb" | "ec-monthly";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_UNKNOWN";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/notices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the notices of the person, from the latest, and counts those not read yet */
        get: {
            parameters: {
                query?: {
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description A page of notices */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            notices: {
                                /** Format: uuid */
                                id: string;
                                /** @enum {string} */
                                kind: "report-submitted" | "approval-waiting" | "nobody-can-approve" | "report-approved" | "report-returned" | "report-to-review" | "report-corrected" | "report-reversed" | "report-reimbursed" | "comment-added" | "expense-waiting" | "bank-account-to-confirm" | "bank-account-entered" | "bank-account-changed" | "bank-account-refused" | "batch-cancelled" | "approval-rules-changed" | "mileage-rate-changed" | "reading-key-changed" | "reading-budget" | "reading-stopped" | "maps-key-changed" | "maps-stopped";
                                /** Format: uuid */
                                reportId: string | null;
                                /** @description Of the report, or the merchant or the trip of an expense that was sent on its own: `data` has `single` */
                                title: string | null;
                                data: {
                                    [key: string]: string;
                                };
                                /** Format: date-time */
                                createdAt: string;
                                /** Format: date-time */
                                readAt: string | null;
                            }[];
                            unread: number;
                            next: string | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/notices/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Marks notices of the person as read. An id that is not one of theirs is passed over */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        ids: string[];
                    } | {
                        /** @enum {boolean} */
                        all: true;
                    };
                };
            };
            responses: {
                /** @description The notices are read */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/notice-preferences": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Tells which notices also come to the person as emails */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Every kind of notice. One that is always sent cannot be switched off */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            preferences: {
                                /** @enum {string} */
                                kind: "report-submitted" | "approval-waiting" | "nobody-can-approve" | "report-approved" | "report-returned" | "report-to-review" | "report-corrected" | "report-reversed" | "report-reimbursed" | "comment-added" | "expense-waiting" | "bank-account-to-confirm" | "bank-account-entered" | "bank-account-changed" | "bank-account-refused" | "batch-cancelled" | "approval-rules-changed" | "mileage-rate-changed" | "reading-key-changed" | "reading-budget" | "reading-stopped" | "maps-key-changed" | "maps-stopped";
                                email: boolean;
                                always: boolean;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Chooses whether one kind of notice also comes to the person as an email */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        kind: "report-submitted" | "approval-waiting" | "nobody-can-approve" | "report-approved" | "report-returned" | "report-to-review" | "report-corrected" | "report-reversed" | "report-reimbursed" | "comment-added" | "expense-waiting" | "bank-account-to-confirm" | "bank-account-entered" | "bank-account-changed" | "bank-account-refused" | "batch-cancelled" | "approval-rules-changed" | "mileage-rate-changed" | "reading-key-changed" | "reading-budget" | "reading-stopped" | "maps-key-changed" | "maps-stopped";
                        email: boolean;
                    };
                };
            };
            responses: {
                /** @description What the person chose */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            kind: "report-submitted" | "approval-waiting" | "nobody-can-approve" | "report-approved" | "report-returned" | "report-to-review" | "report-corrected" | "report-reversed" | "report-reimbursed" | "comment-added" | "expense-waiting" | "bank-account-to-confirm" | "bank-account-entered" | "bank-account-changed" | "bank-account-refused" | "batch-cancelled" | "approval-rules-changed" | "mileage-rate-changed" | "reading-key-changed" | "reading-budget" | "reading-stopped" | "maps-key-changed" | "maps-stopped";
                            email: boolean;
                            always: boolean;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOTICE_NOT_OPTIONAL";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/look": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads the published look of a company */
        get: {
            parameters: {
                query?: {
                    /** @description May be left out where there is one company only */
                    company?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The published look. Only `version`, which is 0, for a company that has the look of Reimbear */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            name?: string;
                            colours?: {
                                light: {
                                    background: string;
                                    panel: string;
                                    text: string;
                                    textMuted: string;
                                    border: string;
                                    highlight: string;
                                    primary: string;
                                    onPrimary: string;
                                    link: string;
                                    success: string;
                                    successBackground: string;
                                    warning: string;
                                    warningBackground: string;
                                    danger: string;
                                    dangerBackground: string;
                                };
                                dark: {
                                    background: string;
                                    panel: string;
                                    text: string;
                                    textMuted: string;
                                    border: string;
                                    highlight: string;
                                    primary: string;
                                    onPrimary: string;
                                    link: string;
                                    success: string;
                                    successBackground: string;
                                    warning: string;
                                    warningBackground: string;
                                    danger: string;
                                    dangerBackground: string;
                                };
                            };
                            /** @description The id of the image of each kind */
                            assets?: {
                                /** Format: uuid */
                                "logo-light": string | null;
                                /** Format: uuid */
                                "logo-dark": string | null;
                                /** Format: uuid */
                                icon: string | null;
                                /** Format: uuid */
                                welcome: string | null;
                            };
                            welcome?: string | null;
                            showBear?: boolean;
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/look/assets/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads an image of the published look of a company */
        get: {
            parameters: {
                query?: {
                    /** @description May be left out where there is one company only */
                    company?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The image */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/png": string;
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/look/draft": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads the look that is being prepared */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            draft: {
                                name: string | null;
                                primary: string | null;
                                accent: string | null;
                                welcome: string | null;
                                footer: string | null;
                                showBear: boolean;
                                /** @description The id of the image of each kind */
                                assets: {
                                    /** Format: uuid */
                                    "logo-light": string | null;
                                    /** Format: uuid */
                                    "logo-dark": string | null;
                                    /** Format: uuid */
                                    icon: string | null;
                                    /** Format: uuid */
                                    welcome: string | null;
                                };
                            };
                            /** @description The colours that are hard to read, and the shades that take their place */
                            adjusted: {
                                /** @enum {string} */
                                mode: "light" | "dark";
                                token: string;
                                from: string;
                                to: string;
                            }[];
                        };
                    };
                };
            };
        };
        /** Replaces the look that is being prepared */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name: string | null;
                        primary: string | null;
                        accent: string | null;
                        welcome: string | null;
                        footer: string | null;
                        showBear: boolean;
                        /** @description The id of the image of each kind */
                        assets: {
                            /** Format: uuid */
                            "logo-light": string | null;
                            /** Format: uuid */
                            "logo-dark": string | null;
                            /** Format: uuid */
                            icon: string | null;
                            /** Format: uuid */
                            welcome: string | null;
                        };
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            draft: {
                                name: string | null;
                                primary: string | null;
                                accent: string | null;
                                welcome: string | null;
                                footer: string | null;
                                showBear: boolean;
                                /** @description The id of the image of each kind */
                                assets: {
                                    /** Format: uuid */
                                    "logo-light": string | null;
                                    /** Format: uuid */
                                    "logo-dark": string | null;
                                    /** Format: uuid */
                                    icon: string | null;
                                    /** Format: uuid */
                                    welcome: string | null;
                                };
                            };
                            /** @description The colours that are hard to read, and the shades that take their place */
                            adjusted: {
                                /** @enum {string} */
                                mode: "light" | "dark";
                                token: string;
                                from: string;
                                to: string;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_IMAGE";
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/look/draft/assets/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads an image of the look that is being prepared, or one that was sent for it */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The image */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "image/png": string;
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/look/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Shows the look that was prepared to everyone */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            version: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/look/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Returns to the look of Reimbear */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            version: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/look/assets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sends an image for the look: the body is a PNG, a JPEG or a WebP of at most 2 MB */
        post: {
            parameters: {
                query: {
                    kind: "logo-light" | "logo-dark" | "icon" | "welcome";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            width: number;
                            height: number;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                413: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "BODY_TOO_LARGE";
                        };
                    };
                };
                /** @description Default Response */
                415: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNSUPPORTED_MEDIA_TYPE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "IMAGE_REFUSED";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
                /** @description Default Response */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PREVIEW_UNAVAILABLE";
                        };
                    };
                };
                /** @description Default Response */
                507: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "STORAGE_FULL" | "COMPANY_STORAGE_FULL";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/expenses": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Lists the expenses of the person: all, those in no report, or those of one report
         * @description With `open` as the report, those that are still with the person: in no report, or in a draft.
         */
        get: {
            parameters: {
                query?: {
                    report?: string;
                    /** @description Whether the receipts of these expenses are given too */
                    receipts?: boolean;
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            expenses: {
                                /** Format: uuid */
                                id: string;
                                version: number;
                                /** @enum {string} */
                                kind: "purchase" | "mileage" | "reversal";
                                /** Format: uuid */
                                reportId: string | null;
                                spentOn: string | null;
                                datePrinted: string | null;
                                merchant: string | null;
                                merchantLatin: string | null;
                                note: string | null;
                                /** Format: uuid */
                                categoryId: string | null;
                                /** Format: uuid */
                                projectId: string | null;
                                country: string | null;
                                currency: string | null;
                                currencyDigits: number | null;
                                amount: number | null;
                                tip: number | null;
                                companyAmount: number | null;
                                rate: string | null;
                                /** @enum {string|null} */
                                rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                                rateDay: string | null;
                                /** Format: uuid */
                                receiptId: string | null;
                                confirmedFields: string[];
                                attendees: string[];
                                /** @enum {string|null} */
                                meal: "breakfast" | "lunch" | "dinner" | null;
                                people: number | null;
                                nights: number | null;
                                city: string | null;
                                cityId: number | null;
                                /** @enum {string|null} */
                                travelsBy: "flight" | "train" | null;
                                fromCity: string | null;
                                fromCityId: number | null;
                                toCity: string | null;
                                toCityId: number | null;
                                bookedOn: string | null;
                                departsOn: string | null;
                                /** @description In a straight line between the two cities, as the server measured it */
                                distanceKm: number | null;
                                lines: {
                                    vatRate: number;
                                    gross: number;
                                    vat: number;
                                }[];
                                taxes: {
                                    label: string;
                                    rate: number | null;
                                    amount: number;
                                }[];
                                trip: {
                                    /** Format: uuid */
                                    vehicleId: string;
                                    from: string;
                                    to: string;
                                    metres: number;
                                    measured: {
                                        /** Format: uuid */
                                        wayId: string;
                                        bothWays: boolean;
                                        /** @description What was measured, there and back when it counts twice */
                                        metres: number;
                                        provider: string;
                                        /** Format: date-time */
                                        measuredAt: string;
                                    } | null;
                                    /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                    hundredthsOfMile?: number;
                                } | null;
                                /** @description Whether it was ever submitted. Deleting it then keeps what was sent */
                                wasSent: boolean;
                                /** @description The fields without which it cannot be sent, those that a rule of the policy which blocks needs included */
                                missing: string[];
                                findings: {
                                    kind: string;
                                    /** @enum {string} */
                                    level: "warn" | "block";
                                    detail?: {
                                        fields: {
                                            field: string;
                                            read: string | null;
                                            sent: string;
                                        }[];
                                        /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                        official?: {
                                            rate: string;
                                            /** Format: date */
                                            day: string;
                                            /** @enum {string} */
                                            source: "ecb" | "ec-monthly";
                                        };
                                        /** @description For the two kinds of the policy */
                                        policy?: {
                                            city?: string | null;
                                            times?: number;
                                            limit?: number;
                                            counted?: number;
                                            excess?: number;
                                            percent?: number | null;
                                            /** @description How many other expenses are in the sum */
                                            others?: number;
                                            from?: string | null;
                                            to?: string | null;
                                            distanceKm?: number | null;
                                            bookedOn?: string;
                                            departsOn?: string;
                                            days?: number;
                                        };
                                    };
                                    /** Format: uuid */
                                    otherExpenseId: string | null;
                                    explanation: string | null;
                                }[];
                                /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                                policy: {
                                    /** @description That of the company, in which all these amounts are */
                                    currency: string;
                                    /** @description One for each rule about amounts that applies */
                                    amounts: {
                                        /** @enum {string} */
                                        rule: "meals" | "guests" | "hotels" | "limit";
                                        /**
                                         * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                         * @enum {string}
                                         */
                                        level: "inform" | "warn" | "block";
                                        /** @description Of a further limit: the category that it is for */
                                        category: string | null;
                                        /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                        missing: ("city" | "nights" | "meal" | "people")[];
                                        allowed: {
                                            /**
                                             * @description What the amount is for
                                             * @enum {string}
                                             */
                                            unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                            /**
                                             * @description Which one, for a limit of a single meal
                                             * @enum {string|null}
                                             */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            /** @description For one of `unit` */
                                            amount: number;
                                            /** @description How many nights or people there are, and else 1 */
                                            times: number;
                                            /** @description `amount` as many times as that */
                                            limit: number;
                                            /**
                                             * @description For which place the amount was entered
                                             * @enum {string}
                                             */
                                            by: "city" | "country" | "everywhere";
                                            country: string | null;
                                            city: string | null;
                                            /** @description Whether the team of the person has it in place of the general one */
                                            isOfTeam: boolean;
                                            /** @description What counts against the limit, with this expense */
                                            counted: number;
                                            /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                            parts?: {
                                                expenseId: string;
                                                /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                                name: string | null;
                                                spentOn: string | null;
                                                /** @enum {string|null} */
                                                meal: "breakfast" | "lunch" | "dinner" | null;
                                                amount: number;
                                            }[];
                                        }[];
                                        above: {
                                            /**
                                             * @description Which of the limits
                                             * @enum {string}
                                             */
                                            unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                            excess: number;
                                            /** @description Of the limit. Null when that is zero */
                                            percent: number | null;
                                        } | null;
                                    }[];
                                    /** @description For a flight, whether it was booked early enough */
                                    booking: {
                                        /**
                                         * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                         * @enum {string}
                                         */
                                        level: "inform" | "warn" | "block";
                                        /** @enum {string|null} */
                                        flight: "short" | "long" | null;
                                        /** @description How many days before the departure the policy asks for */
                                        asked: number | null;
                                        /** @description How many it was */
                                        days: number | null;
                                        /** @description The last day that was early enough */
                                        lastDay: string | null;
                                        /** @description True only when it is certain */
                                        late: boolean;
                                        missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                    } | null;
                                } | null;
                                /** @description For the owner, when something keeps the expense from being sent: the names of those who can help */
                                ask: {
                                    manager: string | null;
                                    administrators: string[];
                                } | null;
                            }[];
                            next: string | null;
                            /** @description When `receipts` asks for them */
                            receipts?: {
                                /** Format: uuid */
                                id: string;
                                /** Format: date-time */
                                receivedAt: string;
                                preview: {
                                    /** @enum {string} */
                                    state: "pending" | "ready" | "failed";
                                };
                                reading: {
                                    /** @enum {string} */
                                    state: "waiting" | "running" | "done" | "failed";
                                    reason: string | null;
                                    fields: {
                                        [key: string]: unknown;
                                    } | null;
                                } | null;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Creates an expense, of which any part can be missing until it is submitted */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        /** Format: date */
                        spentOn?: string | null;
                        merchant?: string | null;
                        merchantLatin?: string | null;
                        note?: string | null;
                        /** Format: uuid */
                        categoryId?: string | null;
                        /** Format: uuid */
                        projectId?: string | null;
                        country?: string | null;
                        currency?: string | null;
                        amount?: number | null;
                        tip?: number | null;
                        chargedAmount?: number | null;
                        typedRate?: string | null;
                        lines?: {
                            vatRate: number;
                            gross: number;
                            vat?: number | null;
                        }[];
                        taxes?: {
                            label: string;
                            rate: number | null;
                            amount: number;
                        }[];
                        attendees?: string[];
                        /** Format: uuid */
                        receiptId?: string | null;
                        confirmedFields?: ("merchant" | "country" | "date" | "total" | "currency" | "taxes" | "tip" | "kind" | "meal" | "city" | "nights" | "travelsBy" | "fromCity" | "toCity" | "bookedOn" | "departsOn")[];
                        /** Format: uuid */
                        reportId?: string | null;
                        /** @enum {string|null} */
                        meal?: "breakfast" | "lunch" | "dinner" | null;
                        /** @description At the table, the owner included */
                        people?: number | null;
                        nights?: number | null;
                        city?: string | null;
                        /** @description The number of the city in the list of cities, with its name. Without it, the city was typed */
                        cityId?: number | null;
                        /** @enum {string|null} */
                        travelsBy?: "flight" | "train" | null;
                        fromCity?: string | null;
                        /** @description The number of the city in the list of cities, with its name. Without it, the city was typed */
                        fromCityId?: number | null;
                        toCity?: string | null;
                        /** @description The number of the city in the list of cities, with its name. Without it, the city was typed */
                        toCityId?: number | null;
                        /**
                         * Format: date
                         * @description As somebody said it, also when it is the day of the expense
                         */
                        bookedOn?: string | null;
                        /**
                         * Format: date
                         * @description It can be to come
                         */
                        departsOn?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "purchase" | "mileage" | "reversal";
                            /** Format: uuid */
                            reportId: string | null;
                            spentOn: string | null;
                            datePrinted: string | null;
                            merchant: string | null;
                            merchantLatin: string | null;
                            note: string | null;
                            /** Format: uuid */
                            categoryId: string | null;
                            /** Format: uuid */
                            projectId: string | null;
                            country: string | null;
                            currency: string | null;
                            currencyDigits: number | null;
                            amount: number | null;
                            tip: number | null;
                            companyAmount: number | null;
                            rate: string | null;
                            /** @enum {string|null} */
                            rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                            rateDay: string | null;
                            /** Format: uuid */
                            receiptId: string | null;
                            confirmedFields: string[];
                            attendees: string[];
                            /** @enum {string|null} */
                            meal: "breakfast" | "lunch" | "dinner" | null;
                            people: number | null;
                            nights: number | null;
                            city: string | null;
                            cityId: number | null;
                            /** @enum {string|null} */
                            travelsBy: "flight" | "train" | null;
                            fromCity: string | null;
                            fromCityId: number | null;
                            toCity: string | null;
                            toCityId: number | null;
                            bookedOn: string | null;
                            departsOn: string | null;
                            /** @description In a straight line between the two cities, as the server measured it */
                            distanceKm: number | null;
                            lines: {
                                vatRate: number;
                                gross: number;
                                vat: number;
                            }[];
                            taxes: {
                                label: string;
                                rate: number | null;
                                amount: number;
                            }[];
                            trip: {
                                /** Format: uuid */
                                vehicleId: string;
                                from: string;
                                to: string;
                                metres: number;
                                measured: {
                                    /** Format: uuid */
                                    wayId: string;
                                    bothWays: boolean;
                                    /** @description What was measured, there and back when it counts twice */
                                    metres: number;
                                    provider: string;
                                    /** Format: date-time */
                                    measuredAt: string;
                                } | null;
                                /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                hundredthsOfMile?: number;
                            } | null;
                            /** @description Whether it was ever submitted. Deleting it then keeps what was sent */
                            wasSent: boolean;
                            /** @description The fields without which it cannot be sent, those that a rule of the policy which blocks needs included */
                            missing: string[];
                            findings: {
                                kind: string;
                                /** @enum {string} */
                                level: "warn" | "block";
                                detail?: {
                                    fields: {
                                        field: string;
                                        read: string | null;
                                        sent: string;
                                    }[];
                                    /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                    official?: {
                                        rate: string;
                                        /** Format: date */
                                        day: string;
                                        /** @enum {string} */
                                        source: "ecb" | "ec-monthly";
                                    };
                                    /** @description For the two kinds of the policy */
                                    policy?: {
                                        city?: string | null;
                                        times?: number;
                                        limit?: number;
                                        counted?: number;
                                        excess?: number;
                                        percent?: number | null;
                                        /** @description How many other expenses are in the sum */
                                        others?: number;
                                        from?: string | null;
                                        to?: string | null;
                                        distanceKm?: number | null;
                                        bookedOn?: string;
                                        departsOn?: string;
                                        days?: number;
                                    };
                                };
                                /** Format: uuid */
                                otherExpenseId: string | null;
                                explanation: string | null;
                            }[];
                            /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                            policy: {
                                /** @description That of the company, in which all these amounts are */
                                currency: string;
                                /** @description One for each rule about amounts that applies */
                                amounts: {
                                    /** @enum {string} */
                                    rule: "meals" | "guests" | "hotels" | "limit";
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @description Of a further limit: the category that it is for */
                                    category: string | null;
                                    /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                    missing: ("city" | "nights" | "meal" | "people")[];
                                    allowed: {
                                        /**
                                         * @description What the amount is for
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /**
                                         * @description Which one, for a limit of a single meal
                                         * @enum {string|null}
                                         */
                                        meal: "breakfast" | "lunch" | "dinner" | null;
                                        /** @description For one of `unit` */
                                        amount: number;
                                        /** @description How many nights or people there are, and else 1 */
                                        times: number;
                                        /** @description `amount` as many times as that */
                                        limit: number;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by: "city" | "country" | "everywhere";
                                        country: string | null;
                                        city: string | null;
                                        /** @description Whether the team of the person has it in place of the general one */
                                        isOfTeam: boolean;
                                        /** @description What counts against the limit, with this expense */
                                        counted: number;
                                        /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                        parts?: {
                                            expenseId: string;
                                            /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                            name: string | null;
                                            spentOn: string | null;
                                            /** @enum {string|null} */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            amount: number;
                                        }[];
                                    }[];
                                    above: {
                                        /**
                                         * @description Which of the limits
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        excess: number;
                                        /** @description Of the limit. Null when that is zero */
                                        percent: number | null;
                                    } | null;
                                }[];
                                /** @description For a flight, whether it was booked early enough */
                                booking: {
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @enum {string|null} */
                                    flight: "short" | "long" | null;
                                    /** @description How many days before the departure the policy asks for */
                                    asked: number | null;
                                    /** @description How many it was */
                                    days: number | null;
                                    /** @description The last day that was early enough */
                                    lastDay: string | null;
                                    /** @description True only when it is certain */
                                    late: boolean;
                                    missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                } | null;
                            } | null;
                            /** @description For the owner, when something keeps the expense from being sent: the names of those who can help */
                            ask: {
                                manager: string | null;
                                administrators: string[];
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "purchase" | "mileage" | "reversal";
                            /** Format: uuid */
                            reportId: string | null;
                            spentOn: string | null;
                            datePrinted: string | null;
                            merchant: string | null;
                            merchantLatin: string | null;
                            note: string | null;
                            /** Format: uuid */
                            categoryId: string | null;
                            /** Format: uuid */
                            projectId: string | null;
                            country: string | null;
                            currency: string | null;
                            currencyDigits: number | null;
                            amount: number | null;
                            tip: number | null;
                            companyAmount: number | null;
                            rate: string | null;
                            /** @enum {string|null} */
                            rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                            rateDay: string | null;
                            /** Format: uuid */
                            receiptId: string | null;
                            confirmedFields: string[];
                            attendees: string[];
                            /** @enum {string|null} */
                            meal: "breakfast" | "lunch" | "dinner" | null;
                            people: number | null;
                            nights: number | null;
                            city: string | null;
                            cityId: number | null;
                            /** @enum {string|null} */
                            travelsBy: "flight" | "train" | null;
                            fromCity: string | null;
                            fromCityId: number | null;
                            toCity: string | null;
                            toCityId: number | null;
                            bookedOn: string | null;
                            departsOn: string | null;
                            /** @description In a straight line between the two cities, as the server measured it */
                            distanceKm: number | null;
                            lines: {
                                vatRate: number;
                                gross: number;
                                vat: number;
                            }[];
                            taxes: {
                                label: string;
                                rate: number | null;
                                amount: number;
                            }[];
                            trip: {
                                /** Format: uuid */
                                vehicleId: string;
                                from: string;
                                to: string;
                                metres: number;
                                measured: {
                                    /** Format: uuid */
                                    wayId: string;
                                    bothWays: boolean;
                                    /** @description What was measured, there and back when it counts twice */
                                    metres: number;
                                    provider: string;
                                    /** Format: date-time */
                                    measuredAt: string;
                                } | null;
                                /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                hundredthsOfMile?: number;
                            } | null;
                            /** @description Whether it was ever submitted. Deleting it then keeps what was sent */
                            wasSent: boolean;
                            /** @description The fields without which it cannot be sent, those that a rule of the policy which blocks needs included */
                            missing: string[];
                            findings: {
                                kind: string;
                                /** @enum {string} */
                                level: "warn" | "block";
                                detail?: {
                                    fields: {
                                        field: string;
                                        read: string | null;
                                        sent: string;
                                    }[];
                                    /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                    official?: {
                                        rate: string;
                                        /** Format: date */
                                        day: string;
                                        /** @enum {string} */
                                        source: "ecb" | "ec-monthly";
                                    };
                                    /** @description For the two kinds of the policy */
                                    policy?: {
                                        city?: string | null;
                                        times?: number;
                                        limit?: number;
                                        counted?: number;
                                        excess?: number;
                                        percent?: number | null;
                                        /** @description How many other expenses are in the sum */
                                        others?: number;
                                        from?: string | null;
                                        to?: string | null;
                                        distanceKm?: number | null;
                                        bookedOn?: string;
                                        departsOn?: string;
                                        days?: number;
                                    };
                                };
                                /** Format: uuid */
                                otherExpenseId: string | null;
                                explanation: string | null;
                            }[];
                            /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                            policy: {
                                /** @description That of the company, in which all these amounts are */
                                currency: string;
                                /** @description One for each rule about amounts that applies */
                                amounts: {
                                    /** @enum {string} */
                                    rule: "meals" | "guests" | "hotels" | "limit";
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @description Of a further limit: the category that it is for */
                                    category: string | null;
                                    /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                    missing: ("city" | "nights" | "meal" | "people")[];
                                    allowed: {
                                        /**
                                         * @description What the amount is for
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /**
                                         * @description Which one, for a limit of a single meal
                                         * @enum {string|null}
                                         */
                                        meal: "breakfast" | "lunch" | "dinner" | null;
                                        /** @description For one of `unit` */
                                        amount: number;
                                        /** @description How many nights or people there are, and else 1 */
                                        times: number;
                                        /** @description `amount` as many times as that */
                                        limit: number;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by: "city" | "country" | "everywhere";
                                        country: string | null;
                                        city: string | null;
                                        /** @description Whether the team of the person has it in place of the general one */
                                        isOfTeam: boolean;
                                        /** @description What counts against the limit, with this expense */
                                        counted: number;
                                        /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                        parts?: {
                                            expenseId: string;
                                            /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                            name: string | null;
                                            spentOn: string | null;
                                            /** @enum {string|null} */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            amount: number;
                                        }[];
                                    }[];
                                    above: {
                                        /**
                                         * @description Which of the limits
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        excess: number;
                                        /** @description Of the limit. Null when that is zero */
                                        percent: number | null;
                                    } | null;
                                }[];
                                /** @description For a flight, whether it was booked early enough */
                                booking: {
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @enum {string|null} */
                                    flight: "short" | "long" | null;
                                    /** @description How many days before the departure the policy asks for */
                                    asked: number | null;
                                    /** @description How many it was */
                                    days: number | null;
                                    /** @description The last day that was early enough */
                                    lastDay: string | null;
                                    /** @description True only when it is certain */
                                    late: boolean;
                                    missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                } | null;
                            } | null;
                            /** @description For the owner, when something keeps the expense from being sent: the names of those who can help */
                            ask: {
                                manager: string | null;
                                administrators: string[];
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "REPORT_NOT_DRAFT" | "REPORT_IS_SINGLE" | "TOO_MANY_UNSENT_EXPENSES";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LINES_DO_NOT_ADD_UP" | "TAXES_TOO_HIGH" | "TAXES_IN_WRONG_PLACE" | "DATE_IN_FUTURE" | "UNKNOWN_COUNTRY" | "UNKNOWN_CITY" | "UNKNOWN_CURRENCY" | "UNKNOWN_CATEGORY" | "UNKNOWN_PROJECT" | "UNKNOWN_RECEIPT" | "UNKNOWN_REPORT" | "REPORT_FULL";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "TOO_MANY_NEW_EXPENSES";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/expenses/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads an expense of the person */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "purchase" | "mileage" | "reversal";
                            /** Format: uuid */
                            reportId: string | null;
                            spentOn: string | null;
                            datePrinted: string | null;
                            merchant: string | null;
                            merchantLatin: string | null;
                            note: string | null;
                            /** Format: uuid */
                            categoryId: string | null;
                            /** Format: uuid */
                            projectId: string | null;
                            country: string | null;
                            currency: string | null;
                            currencyDigits: number | null;
                            amount: number | null;
                            tip: number | null;
                            companyAmount: number | null;
                            rate: string | null;
                            /** @enum {string|null} */
                            rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                            rateDay: string | null;
                            /** Format: uuid */
                            receiptId: string | null;
                            confirmedFields: string[];
                            attendees: string[];
                            /** @enum {string|null} */
                            meal: "breakfast" | "lunch" | "dinner" | null;
                            people: number | null;
                            nights: number | null;
                            city: string | null;
                            cityId: number | null;
                            /** @enum {string|null} */
                            travelsBy: "flight" | "train" | null;
                            fromCity: string | null;
                            fromCityId: number | null;
                            toCity: string | null;
                            toCityId: number | null;
                            bookedOn: string | null;
                            departsOn: string | null;
                            /** @description In a straight line between the two cities, as the server measured it */
                            distanceKm: number | null;
                            lines: {
                                vatRate: number;
                                gross: number;
                                vat: number;
                            }[];
                            taxes: {
                                label: string;
                                rate: number | null;
                                amount: number;
                            }[];
                            trip: {
                                /** Format: uuid */
                                vehicleId: string;
                                from: string;
                                to: string;
                                metres: number;
                                measured: {
                                    /** Format: uuid */
                                    wayId: string;
                                    bothWays: boolean;
                                    /** @description What was measured, there and back when it counts twice */
                                    metres: number;
                                    provider: string;
                                    /** Format: date-time */
                                    measuredAt: string;
                                } | null;
                                /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                hundredthsOfMile?: number;
                            } | null;
                            /** @description Whether it was ever submitted. Deleting it then keeps what was sent */
                            wasSent: boolean;
                            /** @description The fields without which it cannot be sent, those that a rule of the policy which blocks needs included */
                            missing: string[];
                            findings: {
                                kind: string;
                                /** @enum {string} */
                                level: "warn" | "block";
                                detail?: {
                                    fields: {
                                        field: string;
                                        read: string | null;
                                        sent: string;
                                    }[];
                                    /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                    official?: {
                                        rate: string;
                                        /** Format: date */
                                        day: string;
                                        /** @enum {string} */
                                        source: "ecb" | "ec-monthly";
                                    };
                                    /** @description For the two kinds of the policy */
                                    policy?: {
                                        city?: string | null;
                                        times?: number;
                                        limit?: number;
                                        counted?: number;
                                        excess?: number;
                                        percent?: number | null;
                                        /** @description How many other expenses are in the sum */
                                        others?: number;
                                        from?: string | null;
                                        to?: string | null;
                                        distanceKm?: number | null;
                                        bookedOn?: string;
                                        departsOn?: string;
                                        days?: number;
                                    };
                                };
                                /** Format: uuid */
                                otherExpenseId: string | null;
                                explanation: string | null;
                            }[];
                            /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                            policy: {
                                /** @description That of the company, in which all these amounts are */
                                currency: string;
                                /** @description One for each rule about amounts that applies */
                                amounts: {
                                    /** @enum {string} */
                                    rule: "meals" | "guests" | "hotels" | "limit";
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @description Of a further limit: the category that it is for */
                                    category: string | null;
                                    /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                    missing: ("city" | "nights" | "meal" | "people")[];
                                    allowed: {
                                        /**
                                         * @description What the amount is for
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /**
                                         * @description Which one, for a limit of a single meal
                                         * @enum {string|null}
                                         */
                                        meal: "breakfast" | "lunch" | "dinner" | null;
                                        /** @description For one of `unit` */
                                        amount: number;
                                        /** @description How many nights or people there are, and else 1 */
                                        times: number;
                                        /** @description `amount` as many times as that */
                                        limit: number;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by: "city" | "country" | "everywhere";
                                        country: string | null;
                                        city: string | null;
                                        /** @description Whether the team of the person has it in place of the general one */
                                        isOfTeam: boolean;
                                        /** @description What counts against the limit, with this expense */
                                        counted: number;
                                        /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                        parts?: {
                                            expenseId: string;
                                            /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                            name: string | null;
                                            spentOn: string | null;
                                            /** @enum {string|null} */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            amount: number;
                                        }[];
                                    }[];
                                    above: {
                                        /**
                                         * @description Which of the limits
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        excess: number;
                                        /** @description Of the limit. Null when that is zero */
                                        percent: number | null;
                                    } | null;
                                }[];
                                /** @description For a flight, whether it was booked early enough */
                                booking: {
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @enum {string|null} */
                                    flight: "short" | "long" | null;
                                    /** @description How many days before the departure the policy asks for */
                                    asked: number | null;
                                    /** @description How many it was */
                                    days: number | null;
                                    /** @description The last day that was early enough */
                                    lastDay: string | null;
                                    /** @description True only when it is certain */
                                    late: boolean;
                                    missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                } | null;
                            } | null;
                            /** @description For the owner, when something keeps the expense from being sent: the names of those who can help */
                            ask: {
                                manager: string | null;
                                administrators: string[];
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** Deletes an expense with its receipt, or withdraws it if it was ever submitted */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_DRAFT" | "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Changes an expense whose report is a draft. Of a trip, only what does not follow from the trip */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        /** Format: date */
                        spentOn?: string | null;
                        merchant?: string | null;
                        merchantLatin?: string | null;
                        note?: string | null;
                        /** Format: uuid */
                        categoryId?: string | null;
                        /** Format: uuid */
                        projectId?: string | null;
                        country?: string | null;
                        currency?: string | null;
                        amount?: number | null;
                        tip?: number | null;
                        chargedAmount?: number | null;
                        typedRate?: string | null;
                        lines?: {
                            vatRate: number;
                            gross: number;
                            vat?: number | null;
                        }[];
                        taxes?: {
                            label: string;
                            rate: number | null;
                            amount: number;
                        }[];
                        attendees?: string[];
                        /** Format: uuid */
                        receiptId?: string | null;
                        confirmedFields?: ("merchant" | "country" | "date" | "total" | "currency" | "taxes" | "tip" | "kind" | "meal" | "city" | "nights" | "travelsBy" | "fromCity" | "toCity" | "bookedOn" | "departsOn")[];
                        /** Format: uuid */
                        reportId?: string | null;
                        /** @enum {string|null} */
                        meal?: "breakfast" | "lunch" | "dinner" | null;
                        /** @description At the table, the owner included */
                        people?: number | null;
                        nights?: number | null;
                        city?: string | null;
                        /** @description The number of the city in the list of cities, with its name. Without it, the city was typed */
                        cityId?: number | null;
                        /** @enum {string|null} */
                        travelsBy?: "flight" | "train" | null;
                        fromCity?: string | null;
                        /** @description The number of the city in the list of cities, with its name. Without it, the city was typed */
                        fromCityId?: number | null;
                        toCity?: string | null;
                        /** @description The number of the city in the list of cities, with its name. Without it, the city was typed */
                        toCityId?: number | null;
                        /**
                         * Format: date
                         * @description As somebody said it, also when it is the day of the expense
                         */
                        bookedOn?: string | null;
                        /**
                         * Format: date
                         * @description It can be to come
                         */
                        departsOn?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "purchase" | "mileage" | "reversal";
                            /** Format: uuid */
                            reportId: string | null;
                            spentOn: string | null;
                            datePrinted: string | null;
                            merchant: string | null;
                            merchantLatin: string | null;
                            note: string | null;
                            /** Format: uuid */
                            categoryId: string | null;
                            /** Format: uuid */
                            projectId: string | null;
                            country: string | null;
                            currency: string | null;
                            currencyDigits: number | null;
                            amount: number | null;
                            tip: number | null;
                            companyAmount: number | null;
                            rate: string | null;
                            /** @enum {string|null} */
                            rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                            rateDay: string | null;
                            /** Format: uuid */
                            receiptId: string | null;
                            confirmedFields: string[];
                            attendees: string[];
                            /** @enum {string|null} */
                            meal: "breakfast" | "lunch" | "dinner" | null;
                            people: number | null;
                            nights: number | null;
                            city: string | null;
                            cityId: number | null;
                            /** @enum {string|null} */
                            travelsBy: "flight" | "train" | null;
                            fromCity: string | null;
                            fromCityId: number | null;
                            toCity: string | null;
                            toCityId: number | null;
                            bookedOn: string | null;
                            departsOn: string | null;
                            /** @description In a straight line between the two cities, as the server measured it */
                            distanceKm: number | null;
                            lines: {
                                vatRate: number;
                                gross: number;
                                vat: number;
                            }[];
                            taxes: {
                                label: string;
                                rate: number | null;
                                amount: number;
                            }[];
                            trip: {
                                /** Format: uuid */
                                vehicleId: string;
                                from: string;
                                to: string;
                                metres: number;
                                measured: {
                                    /** Format: uuid */
                                    wayId: string;
                                    bothWays: boolean;
                                    /** @description What was measured, there and back when it counts twice */
                                    metres: number;
                                    provider: string;
                                    /** Format: date-time */
                                    measuredAt: string;
                                } | null;
                                /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                hundredthsOfMile?: number;
                            } | null;
                            /** @description Whether it was ever submitted. Deleting it then keeps what was sent */
                            wasSent: boolean;
                            /** @description The fields without which it cannot be sent, those that a rule of the policy which blocks needs included */
                            missing: string[];
                            findings: {
                                kind: string;
                                /** @enum {string} */
                                level: "warn" | "block";
                                detail?: {
                                    fields: {
                                        field: string;
                                        read: string | null;
                                        sent: string;
                                    }[];
                                    /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                    official?: {
                                        rate: string;
                                        /** Format: date */
                                        day: string;
                                        /** @enum {string} */
                                        source: "ecb" | "ec-monthly";
                                    };
                                    /** @description For the two kinds of the policy */
                                    policy?: {
                                        city?: string | null;
                                        times?: number;
                                        limit?: number;
                                        counted?: number;
                                        excess?: number;
                                        percent?: number | null;
                                        /** @description How many other expenses are in the sum */
                                        others?: number;
                                        from?: string | null;
                                        to?: string | null;
                                        distanceKm?: number | null;
                                        bookedOn?: string;
                                        departsOn?: string;
                                        days?: number;
                                    };
                                };
                                /** Format: uuid */
                                otherExpenseId: string | null;
                                explanation: string | null;
                            }[];
                            /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                            policy: {
                                /** @description That of the company, in which all these amounts are */
                                currency: string;
                                /** @description One for each rule about amounts that applies */
                                amounts: {
                                    /** @enum {string} */
                                    rule: "meals" | "guests" | "hotels" | "limit";
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @description Of a further limit: the category that it is for */
                                    category: string | null;
                                    /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                    missing: ("city" | "nights" | "meal" | "people")[];
                                    allowed: {
                                        /**
                                         * @description What the amount is for
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /**
                                         * @description Which one, for a limit of a single meal
                                         * @enum {string|null}
                                         */
                                        meal: "breakfast" | "lunch" | "dinner" | null;
                                        /** @description For one of `unit` */
                                        amount: number;
                                        /** @description How many nights or people there are, and else 1 */
                                        times: number;
                                        /** @description `amount` as many times as that */
                                        limit: number;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by: "city" | "country" | "everywhere";
                                        country: string | null;
                                        city: string | null;
                                        /** @description Whether the team of the person has it in place of the general one */
                                        isOfTeam: boolean;
                                        /** @description What counts against the limit, with this expense */
                                        counted: number;
                                        /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                        parts?: {
                                            expenseId: string;
                                            /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                            name: string | null;
                                            spentOn: string | null;
                                            /** @enum {string|null} */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            amount: number;
                                        }[];
                                    }[];
                                    above: {
                                        /**
                                         * @description Which of the limits
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        excess: number;
                                        /** @description Of the limit. Null when that is zero */
                                        percent: number | null;
                                    } | null;
                                }[];
                                /** @description For a flight, whether it was booked early enough */
                                booking: {
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @enum {string|null} */
                                    flight: "short" | "long" | null;
                                    /** @description How many days before the departure the policy asks for */
                                    asked: number | null;
                                    /** @description How many it was */
                                    days: number | null;
                                    /** @description The last day that was early enough */
                                    lastDay: string | null;
                                    /** @description True only when it is certain */
                                    late: boolean;
                                    missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                } | null;
                            } | null;
                            /** @description For the owner, when something keeps the expense from being sent: the names of those who can help */
                            ask: {
                                manager: string | null;
                                administrators: string[];
                            } | null;
                            dropped: {
                                lines: {
                                    vatRate: number;
                                    gross: number;
                                    vat: number;
                                }[];
                                taxes: {
                                    label: string;
                                    rate: number | null;
                                    amount: number;
                                }[];
                                chargedAmount: number | null;
                                typedRate: string | null;
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_DRAFT" | "REPORT_IS_SINGLE" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LINES_DO_NOT_ADD_UP" | "TAXES_TOO_HIGH" | "TAXES_IN_WRONG_PLACE" | "DATE_IN_FUTURE" | "UNKNOWN_COUNTRY" | "UNKNOWN_CITY" | "UNKNOWN_CURRENCY" | "UNKNOWN_CATEGORY" | "UNKNOWN_PROJECT" | "UNKNOWN_RECEIPT" | "UNKNOWN_REPORT" | "REPORT_FULL";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/vehicles": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the vehicles of the person */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            vehicles: {
                                /** Format: uuid */
                                id: string;
                                name: string;
                                registration: string;
                                /** @enum {string} */
                                kind: "car" | "motorcycle" | "moped" | "bicycle";
                                optionId: string | null;
                                electric: boolean;
                                archived: boolean;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        /** Adds a vehicle */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        /** @enum {string} */
                        kind: "car" | "motorcycle" | "moped" | "bicycle";
                        name: string;
                        registration: string;
                        optionId?: string | null;
                        electric?: boolean;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            registration: string;
                            /** @enum {string} */
                            kind: "car" | "motorcycle" | "moped" | "bicycle";
                            optionId: string | null;
                            electric: boolean;
                            archived: boolean;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            registration: string;
                            /** @enum {string} */
                            kind: "car" | "motorcycle" | "moped" | "bicycle";
                            optionId: string | null;
                            electric: boolean;
                            archived: boolean;
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LIMIT_REACHED" | "ID_ALREADY_USED";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MILEAGE_OPTION_UNKNOWN";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/vehicles/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Changes a vehicle, or archives it */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        name?: string;
                        registration?: string;
                        optionId?: string | null;
                        electric?: boolean;
                        archived?: boolean;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            name: string;
                            registration: string;
                            /** @enum {string} */
                            kind: "car" | "motorcycle" | "moped" | "bicycle";
                            optionId: string | null;
                            electric: boolean;
                            archived: boolean;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MILEAGE_OPTION_UNKNOWN";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/mileage/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists what a vehicle can be paid by on a day */
        get: {
            parameters: {
                query: {
                    day: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            options: {
                                id: string | null;
                                /** @enum {string} */
                                vehicle: "car" | "motorcycle" | "moped" | "bicycle";
                                variant: string | null;
                                system: string | null;
                                /** @enum {string} */
                                purpose: "any" | "reduced";
                                /** @enum {string} */
                                source: "country" | "company";
                                rule: {
                                    /** @enum {string} */
                                    kind: "rate";
                                    perKm: string;
                                    currency: string;
                                    includesFuel: boolean | null;
                                    roundsUpKilometre: boolean;
                                } | {
                                    /** @enum {string} */
                                    kind: "scale";
                                    bands: {
                                        upToKm: number | null;
                                        perKm: string;
                                        plus: string;
                                    }[];
                                    currency: string;
                                    includesFuel: boolean | null;
                                    roundsUpKilometre: boolean;
                                } | {
                                    /** @enum {string} */
                                    kind: "rate";
                                    perMile: string;
                                    currency: string;
                                    includesFuel: boolean | null;
                                    roundsUpKilometre: boolean;
                                };
                                limits: {
                                    yearlyKm: number | null;
                                    monthlyAmount: number | null;
                                };
                                knownUntil: string | null;
                            }[];
                            /** @enum {string|null} */
                            source: "country" | "company" | null;
                            checked: boolean;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/mileage/estimate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Calculates what a trip would be paid if it were submitted now */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /**
                         * Format: uuid
                         * @description The stored trip that is being changed: it keeps its vehicle and its place in the year
                         */
                        expenseId?: string;
                        /** Format: uuid */
                        vehicleId: string;
                        /** Format: date */
                        spentOn: string;
                        metres?: number;
                        /** @description A distance as it was typed in miles, in the place of `metres`. One of the two is needed, and never both */
                        hundredthsOfMile?: number;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description It can be less than zero, when the other trips of the year were paid too much */
                            amount: number;
                            currency: string;
                            rule: {
                                /** @enum {string} */
                                kind: "rate";
                                perKm: string;
                                currency: string;
                                includesFuel: boolean | null;
                                roundsUpKilometre: boolean;
                            } | {
                                /** @enum {string} */
                                kind: "scale";
                                bands: {
                                    upToKm: number | null;
                                    perKm: string;
                                    plus: string;
                                }[];
                                currency: string;
                                includesFuel: boolean | null;
                                roundsUpKilometre: boolean;
                            } | {
                                /** @enum {string} */
                                kind: "rate";
                                perMile: string;
                                currency: string;
                                includesFuel: boolean | null;
                                roundsUpKilometre: boolean;
                            };
                            metresBefore: number;
                            /** @description Null when the trip is paid what the scale gives at its place. Otherwise a trip of the year was taken back or changed, and this one sets the year right: it is paid `scale`, which is what all the `metres` of the year are worth, less the `paid` of the other trips, and not `alone` */
                            year: {
                                metres: number;
                                scale: number;
                                paid: number;
                                alone: number;
                            } | null;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_VEHICLE" | "MILEAGE_RATE_MISSING" | "DATE_IN_FUTURE";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/mileage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Creates the expense of a trip */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        /** Format: date */
                        spentOn: string;
                        /** Format: uuid */
                        vehicleId: string;
                        from: string;
                        to: string;
                        metres?: number;
                        /** @description A distance as it was typed in miles, in the place of `metres`. One of the two is needed, and never both */
                        hundredthsOfMile?: number;
                        roundTrip?: boolean;
                        /** @description The measured way that the distance comes from, with `from` and `to` as it has them. The distance may differ from it, and whoever approves is then told both. Null, or left out of a new trip, when nobody measured it. Left out of a change, it stays until a place or the kind of the vehicle changes */
                        measured?: {
                            /** Format: uuid */
                            wayId: string;
                            /** @description Whether the way counts twice, there and back */
                            bothWays: boolean;
                        } | null;
                        note?: string | null;
                        /** Format: uuid */
                        categoryId?: string | null;
                        /** Format: uuid */
                        projectId?: string | null;
                        /** Format: uuid */
                        reportId?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "mileage";
                            /** Format: uuid */
                            reportId: string | null;
                            spentOn: string;
                            /** Format: uuid */
                            vehicleId: string;
                            from: string;
                            to: string;
                            metres: number;
                            measured: {
                                /** Format: uuid */
                                wayId: string;
                                bothWays: boolean;
                                /** @description What was measured, there and back when it counts twice */
                                metres: number;
                                provider: string;
                                /** Format: date-time */
                                measuredAt: string;
                            } | null;
                            note: string | null;
                            /** Format: uuid */
                            categoryId: string | null;
                            /** Format: uuid */
                            projectId: string | null;
                            country: string;
                            amount: number;
                            currency: string;
                            currencyDigits: number;
                            companyAmount: number;
                            rate: string | null;
                            rateSource: string | null;
                            rateDay: string | null;
                            datePrinted: string | null;
                            missing: string[];
                            findings: {
                                kind: string;
                                /** @enum {string} */
                                level: "warn" | "block";
                                /** Format: uuid */
                                otherExpenseId: string | null;
                                explanation: string | null;
                            }[];
                            /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                            hundredthsOfMile?: number;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "mileage";
                            /** Format: uuid */
                            reportId: string | null;
                            spentOn: string;
                            /** Format: uuid */
                            vehicleId: string;
                            from: string;
                            to: string;
                            metres: number;
                            measured: {
                                /** Format: uuid */
                                wayId: string;
                                bothWays: boolean;
                                /** @description What was measured, there and back when it counts twice */
                                metres: number;
                                provider: string;
                                /** Format: date-time */
                                measuredAt: string;
                            } | null;
                            note: string | null;
                            /** Format: uuid */
                            categoryId: string | null;
                            /** Format: uuid */
                            projectId: string | null;
                            country: string;
                            amount: number;
                            currency: string;
                            currencyDigits: number;
                            companyAmount: number;
                            rate: string | null;
                            rateSource: string | null;
                            rateDay: string | null;
                            datePrinted: string | null;
                            missing: string[];
                            findings: {
                                kind: string;
                                /** @enum {string} */
                                level: "warn" | "block";
                                /** Format: uuid */
                                otherExpenseId: string | null;
                                explanation: string | null;
                            }[];
                            /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                            hundredthsOfMile?: number;
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "REPORT_NOT_DRAFT" | "REPORT_IS_SINGLE" | "TOO_MANY_UNSENT_EXPENSES";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_VEHICLE" | "UNKNOWN_WAY" | "MILEAGE_RATE_MISSING" | "DATE_IN_FUTURE" | "UNKNOWN_CATEGORY" | "UNKNOWN_PROJECT" | "UNKNOWN_REPORT" | "REPORT_FULL";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "TOO_MANY_NEW_EXPENSES";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/mileage/{expenseId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Changes a trip whose report is a draft */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    expenseId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        /** Format: date */
                        spentOn?: string;
                        /** Format: uuid */
                        vehicleId?: string;
                        from?: string;
                        to?: string;
                        metres?: number;
                        /** @description A distance as it was typed in miles, in the place of `metres`. One of the two is needed, and never both */
                        hundredthsOfMile?: number;
                        roundTrip?: boolean;
                        /** @description The measured way that the distance comes from, with `from` and `to` as it has them. The distance may differ from it, and whoever approves is then told both. Null, or left out of a new trip, when nobody measured it. Left out of a change, it stays until a place or the kind of the vehicle changes */
                        measured?: {
                            /** Format: uuid */
                            wayId: string;
                            /** @description Whether the way counts twice, there and back */
                            bothWays: boolean;
                        } | null;
                        note?: string | null;
                        /** Format: uuid */
                        categoryId?: string | null;
                        /** Format: uuid */
                        projectId?: string | null;
                        /** Format: uuid */
                        reportId?: string | null;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "mileage";
                            /** Format: uuid */
                            reportId: string | null;
                            spentOn: string;
                            /** Format: uuid */
                            vehicleId: string;
                            from: string;
                            to: string;
                            metres: number;
                            measured: {
                                /** Format: uuid */
                                wayId: string;
                                bothWays: boolean;
                                /** @description What was measured, there and back when it counts twice */
                                metres: number;
                                provider: string;
                                /** Format: date-time */
                                measuredAt: string;
                            } | null;
                            note: string | null;
                            /** Format: uuid */
                            categoryId: string | null;
                            /** Format: uuid */
                            projectId: string | null;
                            country: string;
                            amount: number;
                            currency: string;
                            currencyDigits: number;
                            companyAmount: number;
                            rate: string | null;
                            rateSource: string | null;
                            rateDay: string | null;
                            datePrinted: string | null;
                            missing: string[];
                            findings: {
                                kind: string;
                                /** @enum {string} */
                                level: "warn" | "block";
                                /** Format: uuid */
                                otherExpenseId: string | null;
                                explanation: string | null;
                            }[];
                            /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                            hundredthsOfMile?: number;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_DRAFT" | "REPORT_IS_SINGLE" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_VEHICLE" | "UNKNOWN_WAY" | "MILEAGE_RATE_MISSING" | "DATE_IN_FUTURE" | "UNKNOWN_CATEGORY" | "UNKNOWN_PROJECT" | "UNKNOWN_REPORT" | "REPORT_FULL";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/mileage/rates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the company's own mileage rates, who decided what, and what its country has today */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            rates: {
                                /** Format: uuid */
                                id: string;
                                /** @enum {string} */
                                vehicleKind: "car" | "motorcycle" | "moped" | "bicycle";
                                fromDay: string;
                                /** @description Null without `perMile`: the company goes back to the official rate */
                                perKm: string | null;
                                setBy: {
                                    /** Format: uuid */
                                    id: string;
                                    name: string;
                                };
                                setAt: string;
                                /** @description Only of a rate by the mile, whose `perKm` is null */
                                perMile?: string;
                            }[];
                            changes: {
                                /** Format: uuid */
                                id: string;
                                /** @enum {string} */
                                vehicleKind: "car" | "motorcycle" | "moped" | "bicycle";
                                fromDay: string;
                                before: string | null;
                                after: string | null;
                                by: {
                                    /** Format: uuid */
                                    id: string;
                                    name: string;
                                };
                                at: string;
                                /**
                                 * @description Only of an amount that is by the mile
                                 * @enum {string}
                                 */
                                beforeUnit?: "mile";
                                /**
                                 * @description Only of an amount that is by the mile
                                 * @enum {string}
                                 */
                                afterUnit?: "mile";
                            }[];
                            country: {
                                options: {
                                    id: string | null;
                                    /** @enum {string} */
                                    vehicle: "car" | "motorcycle" | "moped" | "bicycle";
                                    variant: string | null;
                                    system: string | null;
                                    /** @enum {string} */
                                    purpose: "any" | "reduced";
                                    /** @enum {string} */
                                    source: "country" | "company";
                                    rule: {
                                        /** @enum {string} */
                                        kind: "rate";
                                        perKm: string;
                                        currency: string;
                                        includesFuel: boolean | null;
                                        roundsUpKilometre: boolean;
                                    } | {
                                        /** @enum {string} */
                                        kind: "scale";
                                        bands: {
                                            upToKm: number | null;
                                            perKm: string;
                                            plus: string;
                                        }[];
                                        currency: string;
                                        includesFuel: boolean | null;
                                        roundsUpKilometre: boolean;
                                    };
                                    limits: {
                                        yearlyKm: number | null;
                                        monthlyAmount: number | null;
                                    };
                                    knownUntil: string | null;
                                }[];
                                checked: boolean;
                            };
                        };
                    };
                };
            };
        };
        /** Sets what the company pays for a kind of vehicle from a day on, or goes back to the official rate. Only an administrator sets a past day */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @enum {string} */
                        vehicleKind: "car" | "motorcycle" | "moped" | "bicycle";
                        /** Format: date */
                        fromDay: string;
                        /** @description What a kilometre pays. Null goes back to the official rate */
                        perKm?: string | null;
                        /** @description What a mile pays, in the place of `perKm` */
                        perMile?: string | null;
                        /** @description The rate of that day as the person saw it, null for the official one. When another one counts by now, the answer is 409 `CHANGED_MEANWHILE` */
                        expectedPerKm?: string | null;
                        /** @description The same, in the place of `expectedPerKm`, when that rate was one by the mile */
                        expectedPerMile?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** Format: uuid */
                            id: string;
                            /** @enum {string} */
                            vehicleKind: "car" | "motorcycle" | "moped" | "bicycle";
                            fromDay: string;
                            /** @description Null without `perMile`: the company goes back to the official rate */
                            perKm: string | null;
                            /** @description Only of a rate by the mile, whose `perKm` is null */
                            perMile?: string;
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_IN_THE_PAST" | "MILEAGE_RATE_MISSING";
                        };
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/mileage/rates/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Deletes one of the company's own mileage rates. Only an administrator deletes one of a past day */
        delete: {
            parameters: {
                query?: {
                    /** @description The same as for a change, with `official` for the official rate */
                    expectedPerKm?: string;
                    /** @description The same, in the place of `expectedPerKm`, when that rate was one by the mile */
                    expectedPerMile?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_IN_THE_PAST";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/mileage/years/{year}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Compares what each vehicle was paid for a year with what the scale gives */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    year: number;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            year: number;
                            currency: string;
                            vehicles: {
                                /** Format: uuid */
                                userId: string;
                                person: string;
                                /** Format: uuid */
                                vehicleId: string;
                                name: string;
                                registration: string;
                                /** @enum {string} */
                                kind: "car" | "motorcycle" | "moped" | "bicycle";
                                metres: number;
                                paid: number;
                                scale: number;
                                difference: number;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/maps": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Tells whether the distance of trips is measured, and by whom
         * @description The settings and the use are for administrators and accountants.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            on: boolean;
                            /** @description Who finds the addresses and measures the way */
                            provider: string;
                            /** @enum {string} */
                            state?: "off" | "untested" | "working" | "refused";
                            /**
                             * @description Who gives the key. A company neither sees nor changes the one of the installation
                             * @enum {string}
                             */
                            keyOf?: "company" | "installation";
                            /** @description The last characters of the key */
                            keyEnd?: string | null;
                            /** @description What the company asked the provider since midnight, in its country */
                            requestsToday?: number;
                            /** @description How much a company may ask in a day with the key of the installation. Null with a key of its own */
                            dailyRequests?: number | null;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/maps/key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Gives the key that addresses are found and distances measured with
         * @description With `MAPS_DOWN` the key is kept, and is used once a test of it succeeds.
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        key: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "off" | "untested" | "working" | "refused";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_KEY_OF_INSTALLATION";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_KEY_REFUSED" | "MAPS_DOWN" | "MAPS_LIMIT";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        post?: never;
        /** Removes the key: distances are typed by hand again */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "off" | "untested" | "working" | "refused";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_KEY_OF_INSTALLATION";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/maps/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Tests the key again, which starts the measuring when it works */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "off" | "untested" | "working" | "refused";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_KEY_MISSING" | "MAPS_KEY_OF_INSTALLATION" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_KEY_REFUSED" | "MAPS_DOWN" | "MAPS_LIMIT";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/mileage/places": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Proposes the places that a text can mean, the best first */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @description What was typed. Without it, or below three characters, the places of the last trips of the person */
                        text?: string;
                        /** @enum {string} */
                        language: "en" | "fr" | "de" | "it";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            places: {
                                /** @description Stands for the place when a way is measured. It is good for a day */
                                place: string;
                                /** @description What to write in the field, such as `Bundesplatz 3, 3011 Bern` */
                                text: string;
                                /** @description Its first line, such as `Bundesplatz 3` */
                                name: string;
                                /** @description Its second line, such as `3011 Bern, Switzerland`. It can be empty */
                                detail: string;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_OFF";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_LIMIT";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
                /** @description Default Response */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_DOWN";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/mileage/ways": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Measures the usual way between two places that were proposed */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        from: string;
                        to: string;
                        /** @enum {string} */
                        vehicleKind: "car" | "motorcycle" | "moped" | "bicycle";
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /**
                             * Format: uuid
                             * @description Given with the trip, as `measured.wayId`
                             */
                            id: string;
                            /** @description One way, in whole hundreds of metres, by the usual road */
                            metres: number;
                            minutes: number;
                            from: string;
                            to: string;
                            hasFerry: boolean;
                            hasToll: boolean;
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_OFF";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_PLACE" | "NO_WAY" | "MAPS_LIMIT";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
                /** @description Default Response */
                503: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "MAPS_DOWN";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reading": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Tells whether receipts are read, and by whom
         * @description The settings and the use are for administrators and accountants.
         */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            on: boolean;
                            /** @description Who receives the images */
                            provider: string;
                            /** @enum {string} */
                            state?: "off" | "untested" | "working" | "refused" | "no-credit";
                            /**
                             * @description Who gives the key. A company neither sees nor changes the one of the installation
                             * @enum {string}
                             */
                            keyOf?: "company" | "installation";
                            /** @description The last characters of the key */
                            keyEnd?: string | null;
                            monthlyTokenLimit?: number;
                            dailyPerPerson?: number;
                            months?: {
                                month: string;
                                read: number;
                                failed: number;
                                inputTokens: number;
                                outputTokens: number;
                                /** @description A decimal number */
                                estimatedDollars: string;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Sets how much may be read: tokens in a month, and receipts of one person in a day */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        monthlyTokenLimit?: number;
                        dailyPerPerson?: number;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "off" | "untested" | "working" | "refused" | "no-credit";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "READING_KEY_OF_INSTALLATION";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/reading/key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Gives the key that receipts are read with
         * @description With `PROVIDER_DOWN` the key is kept, and receipts are read once a test of it succeeds.
         */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        key: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "off" | "untested" | "working" | "refused" | "no-credit";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "READING_KEY_OF_INSTALLATION";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "KEY_REFUSED" | "NO_CREDIT" | "PROVIDER_DOWN";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        post?: never;
        /** Removes the key: receipts are no longer read */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "off" | "untested" | "working" | "refused" | "no-credit";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "READING_KEY_OF_INSTALLATION";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reading/test": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Tests the key again, which starts the reading when it works */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "off" | "untested" | "working" | "refused" | "no-credit";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "READING_KEY_MISSING" | "READING_KEY_OF_INSTALLATION" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "KEY_REFUSED" | "NO_CREDIT" | "PROVIDER_DOWN";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reading/seen": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Says that the caller was told who receives the images of their receipts */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Their receipts can be read from now on */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the reports of the person, from the newest, and what the company owes them */
        get: {
            parameters: {
                query?: {
                    state?: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                    /** @description Whether it is said who has each report, and how one came back */
                    details?: boolean;
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            reports: {
                                id: string;
                                number: number;
                                title: string;
                                /** @description Whether it is one expense that was sent on its own, which no screen calls a report */
                                single: boolean;
                                /** @enum {string} */
                                state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                                version: number;
                                currency: string;
                                /** @description In the currency of the company. Of a draft, what its expenses come to so far */
                                total: number;
                                /** @description The report that this one takes back */
                                reversesId: string | null;
                                /** Format: date-time */
                                createdAt: string;
                                /** Format: date-time */
                                submittedAt: string | null;
                                /** @description How many expenses it holds */
                                count: number;
                                /** @description With `details`, the names of those who can approve it now. Empty when it waits for no approval */
                                waitingFor?: string[];
                                /** @description With `details`, how a draft was sent back to its owner. Null when it was not */
                                returned?: {
                                    /** @enum {string} */
                                    action: "refuse" | "ask-correction" | "return";
                                    reason: string | null;
                                } | null;
                            }[];
                            next: string | null;
                            /** @description What was approved and is not reimbursed yet, whatever the page and the state that are asked for */
                            owed: {
                                amount: number;
                                currency: string;
                            };
                        };
                    };
                };
            };
        };
        put?: never;
        /** Creates a report of expenses that are in no other, or of none yet */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        title: string;
                        expenseIds: string[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            number: number;
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            number: number;
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "EXPENSE_IN_REPORT";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_EXPENSE" | "REPORT_FULL";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reports/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Reads a report with all that it holds, and what the caller can do with it */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            number: number;
                            title: string;
                            /** @description Whether it is one expense that was sent on its own, which no screen calls a report */
                            single: boolean;
                            /** @enum {string} */
                            state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                            version: number;
                            currency: string;
                            /** @description In the currency of the company. Of a draft, what its expenses come to so far */
                            total: number;
                            /** @description The report that this one takes back */
                            reversesId: string | null;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            submittedAt: string | null;
                            round: number;
                            /** @enum {integer} */
                            level: 1 | 2;
                            owner: {
                                userId: string;
                                name: string;
                            };
                            totals: {
                                currency: string;
                                amount: number;
                            }[];
                            /** @description The round that is shown as it was sent, to whoever may not see what its owner changes. Null: as it is now */
                            asSentInRound: number | null;
                            /** @description The report that takes this one back: what was owed for it is deducted again */
                            reversedBy: {
                                /** @description Null for whoever may not read the reversal */
                                id: string | null;
                                reason: string | null;
                                /** Format: date-time */
                                at: string;
                            } | null;
                            expenses: {
                                /** Format: uuid */
                                id: string;
                                version: number;
                                /** @enum {string} */
                                kind: "purchase" | "mileage" | "reversal";
                                /** Format: uuid */
                                reportId: string | null;
                                spentOn: string | null;
                                datePrinted: string | null;
                                merchant: string | null;
                                merchantLatin: string | null;
                                note: string | null;
                                /** Format: uuid */
                                categoryId: string | null;
                                /** Format: uuid */
                                projectId: string | null;
                                country: string | null;
                                currency: string | null;
                                currencyDigits: number | null;
                                amount: number | null;
                                tip: number | null;
                                companyAmount: number | null;
                                rate: string | null;
                                /** @enum {string|null} */
                                rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                                rateDay: string | null;
                                /** Format: uuid */
                                receiptId: string | null;
                                confirmedFields: string[];
                                attendees: string[];
                                /** @enum {string|null} */
                                meal: "breakfast" | "lunch" | "dinner" | null;
                                people: number | null;
                                nights: number | null;
                                city: string | null;
                                cityId: number | null;
                                /** @enum {string|null} */
                                travelsBy: "flight" | "train" | null;
                                fromCity: string | null;
                                fromCityId: number | null;
                                toCity: string | null;
                                toCityId: number | null;
                                bookedOn: string | null;
                                departsOn: string | null;
                                /** @description In a straight line between the two cities, as the server measured it */
                                distanceKm: number | null;
                                lines: {
                                    vatRate: number;
                                    gross: number;
                                    vat: number;
                                }[];
                                taxes: {
                                    label: string;
                                    rate: number | null;
                                    amount: number;
                                }[];
                                trip: {
                                    /** Format: uuid */
                                    vehicleId: string;
                                    from: string;
                                    to: string;
                                    metres: number;
                                    measured: {
                                        /** Format: uuid */
                                        wayId: string;
                                        bothWays: boolean;
                                        /** @description What was measured, there and back when it counts twice */
                                        metres: number;
                                        provider: string;
                                        /** Format: date-time */
                                        measuredAt: string;
                                    } | null;
                                    /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                    hundredthsOfMile?: number;
                                } | null;
                                /** @description Whether it was ever submitted. Deleting it then keeps what was sent */
                                wasSent: boolean;
                                /** @description The fields without which it cannot be sent, those that a rule of the policy which blocks needs included */
                                missing: string[];
                                findings: {
                                    /** @enum {string} */
                                    kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                                    /** @enum {string} */
                                    level: "warn" | "block";
                                    /** @description The rule as it was when the report was sent. Null for a flag */
                                    rule: {
                                        kind: string;
                                        /** @description Null for a rule of the policy that is for no category */
                                        category?: string | null;
                                        max?: number;
                                        above?: number;
                                        currency?: string;
                                        days?: number;
                                        rule?: string;
                                        /** @enum {string} */
                                        unit?: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /** @enum {string|null} */
                                        meal?: "breakfast" | "lunch" | "dinner" | null;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by?: "city" | "country" | "everywhere";
                                        country?: string | null;
                                        isOfTeam?: boolean;
                                        /** @enum {string|null} */
                                        flight?: "short" | "long" | null;
                                        longFromKm?: number;
                                    } | null;
                                    /** @description Of a duplicate. Null when someone else has the other expense */
                                    otherExpenseId: string | null;
                                    explanation: string | null;
                                    /** @description For the flags of a reading: each field that the person changed or typed, what was read and what was sent. For the policy: no field, and what was compared */
                                    detail?: {
                                        fields: {
                                            field: string;
                                            read: string | null;
                                            sent: string;
                                        }[];
                                        /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                        official?: {
                                            rate: string;
                                            /** Format: date */
                                            day: string;
                                            /** @enum {string} */
                                            source: "ecb" | "ec-monthly";
                                        };
                                        /** @description For the two kinds of the policy */
                                        policy?: {
                                            city?: string | null;
                                            times?: number;
                                            limit?: number;
                                            counted?: number;
                                            excess?: number;
                                            percent?: number | null;
                                            /** @description How many other expenses are in the sum */
                                            others?: number;
                                            from?: string | null;
                                            to?: string | null;
                                            distanceKm?: number | null;
                                            bookedOn?: string;
                                            departsOn?: string;
                                            days?: number;
                                        };
                                    };
                                }[];
                                /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                                policy: {
                                    /** @description That of the company, in which all these amounts are */
                                    currency: string;
                                    /** @description One for each rule about amounts that applies */
                                    amounts: {
                                        /** @enum {string} */
                                        rule: "meals" | "guests" | "hotels" | "limit";
                                        /**
                                         * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                         * @enum {string}
                                         */
                                        level: "inform" | "warn" | "block";
                                        /** @description Of a further limit: the category that it is for */
                                        category: string | null;
                                        /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                        missing: ("city" | "nights" | "meal" | "people")[];
                                        allowed: {
                                            /**
                                             * @description What the amount is for
                                             * @enum {string}
                                             */
                                            unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                            /**
                                             * @description Which one, for a limit of a single meal
                                             * @enum {string|null}
                                             */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            /** @description For one of `unit` */
                                            amount: number;
                                            /** @description How many nights or people there are, and else 1 */
                                            times: number;
                                            /** @description `amount` as many times as that */
                                            limit: number;
                                            /**
                                             * @description For which place the amount was entered
                                             * @enum {string}
                                             */
                                            by: "city" | "country" | "everywhere";
                                            country: string | null;
                                            city: string | null;
                                            /** @description Whether the team of the person has it in place of the general one */
                                            isOfTeam: boolean;
                                            /** @description What counts against the limit, with this expense */
                                            counted: number;
                                            /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                            parts?: {
                                                expenseId: string;
                                                /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                                name: string | null;
                                                spentOn: string | null;
                                                /** @enum {string|null} */
                                                meal: "breakfast" | "lunch" | "dinner" | null;
                                                amount: number;
                                            }[];
                                        }[];
                                        above: {
                                            /**
                                             * @description Which of the limits
                                             * @enum {string}
                                             */
                                            unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                            excess: number;
                                            /** @description Of the limit. Null when that is zero */
                                            percent: number | null;
                                        } | null;
                                    }[];
                                    /** @description For a flight, whether it was booked early enough */
                                    booking: {
                                        /**
                                         * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                         * @enum {string}
                                         */
                                        level: "inform" | "warn" | "block";
                                        /** @enum {string|null} */
                                        flight: "short" | "long" | null;
                                        /** @description How many days before the departure the policy asks for */
                                        asked: number | null;
                                        /** @description How many it was */
                                        days: number | null;
                                        /** @description The last day that was early enough */
                                        lastDay: string | null;
                                        /** @description True only when it is certain */
                                        late: boolean;
                                        missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                    } | null;
                                } | null;
                                /** @description For the owner, when something keeps the expense from being sent: the names of those who can help */
                                ask: {
                                    manager: string | null;
                                    administrators: string[];
                                } | null;
                                comments: {
                                    id: string;
                                    by: {
                                        userId: string;
                                        name: string;
                                    };
                                    body: string;
                                    expenseId: string | null;
                                    /** Format: date-time */
                                    createdAt: string;
                                }[];
                                /** @description What accounting changed of what was sent, if it did, with who changed it last */
                                corrected?: {
                                    categoryId?: {
                                        from: string | null;
                                        to: string | null;
                                        by: {
                                            userId: string;
                                            name: string;
                                        };
                                        /** Format: date-time */
                                        at: string;
                                    };
                                    projectId?: {
                                        from: string | null;
                                        to: string | null;
                                        by: {
                                            userId: string;
                                            name: string;
                                        };
                                        /** Format: date-time */
                                        at: string;
                                    };
                                    lines?: {
                                        from: {
                                            vatRate: number;
                                            gross: number;
                                            vat: number;
                                        }[];
                                        to: {
                                            vatRate: number;
                                            gross: number;
                                            vat: number;
                                        }[];
                                        by: {
                                            userId: string;
                                            name: string;
                                        };
                                        /** Format: date-time */
                                        at: string;
                                    };
                                };
                            }[];
                            /** @description About the report, or about an expense that has left it */
                            comments: {
                                id: string;
                                by: {
                                    userId: string;
                                    name: string;
                                };
                                body: string;
                                expenseId: string | null;
                                /** Format: date-time */
                                createdAt: string;
                            }[];
                            steps: {
                                round: number;
                                /** @enum {string} */
                                action: "create" | "submit" | "withdraw" | "approve" | "refuse" | "ask-correction" | "correct" | "return" | "review" | "export" | "reimburse" | "reverse";
                                /** @enum {string|null} */
                                from: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed" | null;
                                /** @enum {string} */
                                to: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                                by: {
                                    userId: string;
                                    name: string;
                                } | null;
                                reason: string | null;
                                /** Format: date-time */
                                at: string;
                            }[];
                            approvals: {
                                round: number;
                                /** @enum {integer} */
                                level: 1 | 2;
                                /** @enum {string} */
                                decision: "approved" | "refused" | "correction";
                                by: {
                                    userId: string;
                                    name: string;
                                };
                                actingFor: {
                                    userId: string;
                                    name: string;
                                } | null;
                                reason: string | null;
                                /** Format: date-time */
                                at: string;
                            }[];
                            /** @description What the caller can do now */
                            actions: ("edit" | "delete" | "submit" | "withdraw" | "approve" | "refuse" | "ask-correction" | "correct" | "return" | "review" | "export" | "reimburse" | "reverse" | "comment")[];
                            /** @description The names of those who can do the next step. Of a draft, of those who can approve it once it is sent */
                            waitingFor: string[];
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        /** Deletes a draft that was never submitted. Its expenses are kept */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Done */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_DRAFT" | "REPORT_WAS_SUBMITTED" | "REPORT_IS_SINGLE";
                        };
                    };
                };
            };
        };
        options?: never;
        head?: never;
        /** Renames a draft, and moves expenses into it and out of it */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        title?: string;
                        add?: string[];
                        remove?: string[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_DRAFT" | "REPORT_IS_SINGLE" | "CHANGED_MEANWHILE" | "EXPENSE_IN_REPORT";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_EXPENSE" | "REPORT_FULL";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/reports/{id}/submit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sends a report to whoever approves it, and says which amounts were fixed otherwise than shown */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        /** @description What the person says of what was found, by expense and kind */
                        explanations: {
                            /** Format: uuid */
                            expenseId: string;
                            /** @enum {string} */
                            kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                            text: string;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            total: number;
                            /** @description The amounts that were fixed otherwise than the person saw them: a newer rate, or the place of a trip */
                            changedAmounts: {
                                expenseId: string;
                                from: number | null;
                                to: number;
                            }[];
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_DRAFT" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_EMPTY" | "EXPENSES_INCOMPLETE" | "UNCONFIRMED_FIELDS" | "RULE_BLOCKS" | "MILEAGE_RATE_MISSING";
                            /** @description With `EXPENSES_INCOMPLETE`, what is `missing`. With `UNCONFIRMED_FIELDS`, the doubtful `fields` */
                            expenses?: {
                                id: string;
                                missing?: string[];
                                fields?: string[];
                            }[];
                            /** @description With `RULE_BLOCKS` */
                            findings?: {
                                expenseId: string;
                                /** @enum {string} */
                                kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                                /** @enum {string} */
                                level: "warn" | "block";
                                /** @description The rule as it was when the report was sent. Null for a flag */
                                rule: {
                                    kind: string;
                                    /** @description Null for a rule of the policy that is for no category */
                                    category?: string | null;
                                    max?: number;
                                    above?: number;
                                    currency?: string;
                                    days?: number;
                                    rule?: string;
                                    /** @enum {string} */
                                    unit?: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                    /** @enum {string|null} */
                                    meal?: "breakfast" | "lunch" | "dinner" | null;
                                    /**
                                     * @description For which place the amount was entered
                                     * @enum {string}
                                     */
                                    by?: "city" | "country" | "everywhere";
                                    country?: string | null;
                                    isOfTeam?: boolean;
                                    /** @enum {string|null} */
                                    flight?: "short" | "long" | null;
                                    longFromKm?: number;
                                } | null;
                                /** @description Of a duplicate. Null when someone else has the other expense */
                                otherExpenseId: string | null;
                                explanation: string | null;
                                /** @description For the flags of a reading: each field that the person changed or typed, what was read and what was sent. For the policy: no field, and what was compared */
                                detail?: {
                                    fields: {
                                        field: string;
                                        read: string | null;
                                        sent: string;
                                    }[];
                                    /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                    official?: {
                                        rate: string;
                                        /** Format: date */
                                        day: string;
                                        /** @enum {string} */
                                        source: "ecb" | "ec-monthly";
                                    };
                                    /** @description For the two kinds of the policy */
                                    policy?: {
                                        city?: string | null;
                                        times?: number;
                                        limit?: number;
                                        counted?: number;
                                        excess?: number;
                                        percent?: number | null;
                                        /** @description How many other expenses are in the sum */
                                        others?: number;
                                        from?: string | null;
                                        to?: string | null;
                                        distanceKm?: number | null;
                                        bookedOn?: string;
                                        departsOn?: string;
                                        days?: number;
                                    };
                                };
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reports/{id}/withdraw": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Takes a report back while nobody has decided on it */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ALREADY_DECIDED" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reports/{id}/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Comments on a report that the caller may read, or on one of its expenses */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /**
                         * Format: uuid
                         * @description Made by the caller, so that a comment that is sent again is written once
                         */
                        id?: string;
                        body: string;
                        /** Format: uuid */
                        expenseId?: string;
                    };
                };
            };
            responses: {
                /** @description The same comment was sent before */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            by: {
                                userId: string;
                                name: string;
                            };
                            body: string;
                            expenseId: string | null;
                            /** Format: date-time */
                            createdAt: string;
                        };
                    };
                };
                /** @description The comment is written */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            by: {
                                userId: string;
                                name: string;
                            };
                            body: string;
                            expenseId: string | null;
                            /** Format: date-time */
                            createdAt: string;
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "COMMENTS_CLOSED" | "COMMENTS_FULL" | "ID_ALREADY_USED";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_EXPENSE";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/expenses/submit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sends expenses on their own, without a report, and says for each why it was not sent */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        expenses: {
                            /** Format: uuid */
                            id: string;
                            version: number;
                        }[];
                        /** @description What the person says of what was found, by expense and kind */
                        explanations: {
                            /** Format: uuid */
                            expenseId: string;
                            /** @enum {string} */
                            kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                            text: string;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            results: {
                                id: string;
                                reportId: string | null;
                                /** @enum {string|null} */
                                code: "EXPENSES_INCOMPLETE" | "UNCONFIRMED_FIELDS" | "RULE_BLOCKS" | "EXPENSE_IN_REPORT" | "CHANGED_MEANWHILE" | "UNKNOWN_EXPENSE" | "MILEAGE_RATE_MISSING" | null;
                                missing?: string[];
                                fields?: string[];
                                findings?: {
                                    expenseId: string;
                                    /** @enum {string} */
                                    kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                                    /** @enum {string} */
                                    level: "warn" | "block";
                                    /** @description The rule as it was when the report was sent. Null for a flag */
                                    rule: {
                                        kind: string;
                                        /** @description Null for a rule of the policy that is for no category */
                                        category?: string | null;
                                        max?: number;
                                        above?: number;
                                        currency?: string;
                                        days?: number;
                                        rule?: string;
                                        /** @enum {string} */
                                        unit?: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /** @enum {string|null} */
                                        meal?: "breakfast" | "lunch" | "dinner" | null;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by?: "city" | "country" | "everywhere";
                                        country?: string | null;
                                        isOfTeam?: boolean;
                                        /** @enum {string|null} */
                                        flight?: "short" | "long" | null;
                                        longFromKm?: number;
                                    } | null;
                                    /** @description Of a duplicate. Null when someone else has the other expense */
                                    otherExpenseId: string | null;
                                    explanation: string | null;
                                    /** @description For the flags of a reading: each field that the person changed or typed, what was read and what was sent. For the policy: no field, and what was compared */
                                    detail?: {
                                        fields: {
                                            field: string;
                                            read: string | null;
                                            sent: string;
                                        }[];
                                        /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                        official?: {
                                            rate: string;
                                            /** Format: date */
                                            day: string;
                                            /** @enum {string} */
                                            source: "ecb" | "ec-monthly";
                                        };
                                        /** @description For the two kinds of the policy */
                                        policy?: {
                                            city?: string | null;
                                            times?: number;
                                            limit?: number;
                                            counted?: number;
                                            excess?: number;
                                            percent?: number | null;
                                            /** @description How many other expenses are in the sum */
                                            others?: number;
                                            from?: string | null;
                                            to?: string | null;
                                            distanceKm?: number | null;
                                            bookedOn?: string;
                                            departsOn?: string;
                                            days?: number;
                                        };
                                    };
                                }[];
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                            retryAfter: number;
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/approvals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the reports that wait for a decision of the caller, from the latest */
        get: {
            parameters: {
                query?: {
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            reports: {
                                id: string;
                                number: number;
                                title: string;
                                single: boolean;
                                version: number;
                                owner: {
                                    userId: string;
                                    name: string;
                                };
                                /** Format: date-time */
                                submittedAt: string;
                                total: number;
                                currency: string;
                                /** @description What was paid in each currency */
                                totals: {
                                    currency: string;
                                    amount: number;
                                }[];
                                count: number;
                                findings: {
                                    /** @enum {string} */
                                    kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                                    /** @enum {string} */
                                    level: "warn" | "block";
                                    count: number;
                                }[];
                                flagged: boolean;
                                /** @description Whether a limit of the policy was not checked, because something was missing. It is no finding, and the report is not approved with others all the same */
                                notChecked: boolean;
                                actingFor: {
                                    userId: string;
                                    name: string;
                                } | null;
                                /** @enum {integer} */
                                level: 1 | 2;
                            }[];
                            next: string | null;
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/approvals/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Approves several reports, each on its own, and says for each why it was not */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        reports: {
                            /** Format: uuid */
                            id: string;
                            version: number;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            results: {
                                id: string;
                                /** @enum {string|null} */
                                code: "NOT_YOURS_TO_APPROVE" | "CHANGED_MEANWHILE" | "ALREADY_DECIDED" | "OPEN_IT_FIRST" | null;
                            }[];
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/approvals/{id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Approves a report */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        reason?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            /** @enum {string} */
                            state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                            /** @enum {integer} */
                            level: 1 | 2;
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ALREADY_DECIDED" | "CHANGED_MEANWHILE";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/approvals/{id}/refuse": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Refuses a report and gives it back to its owner, with a reason */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        reason?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            /** @enum {string} */
                            state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                            /** @enum {integer} */
                            level: 1 | 2;
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ALREADY_DECIDED" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REASON_REQUIRED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/approvals/{id}/ask-correction": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Gives a report back to its owner to correct it, with a reason */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        reason?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            /** @enum {string} */
                            state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                            /** @enum {integer} */
                            level: 1 | 2;
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ALREADY_DECIDED" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REASON_REQUIRED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the expenses of the reports that were sent, from the report that was sent last */
        get: {
            parameters: {
                query?: {
                    state?: "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                    person?: string;
                    from?: string;
                    to?: string;
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            expenses: {
                                report: {
                                    id: string;
                                    number: number;
                                    title: string;
                                    single: boolean;
                                    /** @enum {string} */
                                    state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                                    version: number;
                                    reversesId: string | null;
                                    /** @description Whether another report takes this one back, wherever that one is */
                                    reversed: boolean;
                                    /** Format: date-time */
                                    submittedAt: string | null;
                                    /** @description Of the whole report, also those that the filter or the page leaves out */
                                    expenses: number;
                                    /** @description What all of them come to, in the currency of the company */
                                    amount: number;
                                    /** @description There, and true, when the company kept its taxes as printed as the report was sent. Nobody was asked for a rate: where all lines of a purchase have 0, its rate is not known */
                                    sentAsPrinted?: boolean;
                                };
                                owner: {
                                    userId: string;
                                    name: string;
                                };
                                id: string;
                                version: number;
                                /** @enum {string} */
                                kind: "purchase" | "mileage" | "reversal";
                                spentOn: string | null;
                                merchant: string | null;
                                merchantLatin: string | null;
                                note: string | null;
                                trip: {
                                    from: string;
                                    to: string;
                                    metres: number;
                                    /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                    hundredthsOfMile?: number;
                                } | null;
                                country: string | null;
                                currency: string | null;
                                currencyDigits: number | null;
                                amount: number | null;
                                companyAmount: number | null;
                                rate: string | null;
                                /** @enum {string|null} */
                                rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                                rateDay: string | null;
                                receiptId: string | null;
                                category: {
                                    id: string;
                                    name: string;
                                } | null;
                                project: {
                                    id: string;
                                    name: string;
                                } | null;
                                taxes: {
                                    label: string;
                                    rate: number | null;
                                    amount: number;
                                }[];
                                findings: {
                                    /** @enum {string} */
                                    kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                                    /** @enum {string} */
                                    level: "warn" | "block";
                                    rule: {
                                        kind: string;
                                        /** @enum {string} */
                                        level: "warn" | "block";
                                        category?: string | null;
                                        max?: number;
                                        above?: number;
                                        currency?: string;
                                        days?: number;
                                        rule?: string;
                                        /** @enum {string} */
                                        unit?: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /** @enum {string|null} */
                                        meal?: "breakfast" | "lunch" | "dinner" | null;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by?: "city" | "country" | "everywhere";
                                        country?: string | null;
                                        isOfTeam?: boolean;
                                        /** @enum {string|null} */
                                        flight?: "short" | "long" | null;
                                        longFromKm?: number;
                                    } | null;
                                    /** @description The other expense of a duplicate, once it was sent */
                                    otherExpenseId: string | null;
                                    explanation: string | null;
                                    detail?: {
                                        fields: {
                                            field: string;
                                            read: string | null;
                                            sent: string;
                                        }[];
                                        /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                        official?: {
                                            rate: string;
                                            /** Format: date */
                                            day: string;
                                            /** @enum {string} */
                                            source: "ecb" | "ec-monthly";
                                        };
                                        /** @description For the two kinds of the policy */
                                        policy?: {
                                            city?: string | null;
                                            times?: number;
                                            limit?: number;
                                            counted?: number;
                                            excess?: number;
                                            percent?: number | null;
                                            /** @description How many other expenses are in the sum */
                                            others?: number;
                                            from?: string | null;
                                            to?: string | null;
                                            distanceKm?: number | null;
                                            bookedOn?: string;
                                            departsOn?: string;
                                            days?: number;
                                        };
                                    };
                                }[];
                                /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                                policy: {
                                    /** @description That of the company, in which all these amounts are */
                                    currency: string;
                                    /** @description One for each rule about amounts that applies */
                                    amounts: {
                                        /** @enum {string} */
                                        rule: "meals" | "guests" | "hotels" | "limit";
                                        /**
                                         * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                         * @enum {string}
                                         */
                                        level: "inform" | "warn" | "block";
                                        /** @description Of a further limit: the category that it is for */
                                        category: string | null;
                                        /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                        missing: ("city" | "nights" | "meal" | "people")[];
                                        allowed: {
                                            /**
                                             * @description What the amount is for
                                             * @enum {string}
                                             */
                                            unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                            /**
                                             * @description Which one, for a limit of a single meal
                                             * @enum {string|null}
                                             */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            /** @description For one of `unit` */
                                            amount: number;
                                            /** @description How many nights or people there are, and else 1 */
                                            times: number;
                                            /** @description `amount` as many times as that */
                                            limit: number;
                                            /**
                                             * @description For which place the amount was entered
                                             * @enum {string}
                                             */
                                            by: "city" | "country" | "everywhere";
                                            country: string | null;
                                            city: string | null;
                                            /** @description Whether the team of the person has it in place of the general one */
                                            isOfTeam: boolean;
                                            /** @description What counts against the limit, with this expense */
                                            counted: number;
                                            /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                            parts?: {
                                                expenseId: string;
                                                /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                                name: string | null;
                                                spentOn: string | null;
                                                /** @enum {string|null} */
                                                meal: "breakfast" | "lunch" | "dinner" | null;
                                                amount: number;
                                            }[];
                                        }[];
                                        above: {
                                            /**
                                             * @description Which of the limits
                                             * @enum {string}
                                             */
                                            unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                            excess: number;
                                            /** @description Of the limit. Null when that is zero */
                                            percent: number | null;
                                        } | null;
                                    }[];
                                    /** @description For a flight, whether it was booked early enough */
                                    booking: {
                                        /**
                                         * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                         * @enum {string}
                                         */
                                        level: "inform" | "warn" | "block";
                                        /** @enum {string|null} */
                                        flight: "short" | "long" | null;
                                        /** @description How many days before the departure the policy asks for */
                                        asked: number | null;
                                        /** @description How many it was */
                                        days: number | null;
                                        /** @description The last day that was early enough */
                                        lastDay: string | null;
                                        /** @description True only when it is certain */
                                        late: boolean;
                                        missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                    } | null;
                                } | null;
                                /** @description What the reading was not sure of */
                                doubts: ("merchant" | "country" | "date" | "total" | "currency" | "taxes" | "tip" | "kind")[];
                                lines: {
                                    position: number;
                                    vatRate: number;
                                    gross: number;
                                    vat: number;
                                    account: string | null;
                                    vatAccount: string | null;
                                    recoveryPercent: number | null;
                                    /** @description In the currency of the company: as it was booked, or as it would be now */
                                    booked: {
                                        gross: number;
                                        vat: number;
                                        recoverable: number;
                                        percent: number;
                                        account: string | null;
                                        accountName: string | null;
                                        vatAccount: string | null;
                                        vatAccountName: string | null;
                                    };
                                    problems: ("ACCOUNT_MISSING" | "ACCOUNT_INVALID" | "VAT_ACCOUNT_MISSING")[];
                                }[];
                            }[];
                            /** @description Of all that the filter finds, and not of this page alone */
                            totals: {
                                expenses: number;
                                amount: number;
                                currency: string;
                            };
                            next: string | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/review/foreign-taxes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Adds up the taxes paid in other countries, by country, currency, label and rate */
        get: {
            parameters: {
                query?: {
                    from?: string;
                    to?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            taxes: {
                                country: string | null;
                                currency: string | null;
                                currencyDigits: number | null;
                                label: string;
                                rate: number | null;
                                amount: number;
                                expenses: number;
                                /** @description Whether the refund procedure of the European Union covers it */
                                inUnion: boolean;
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/review/expenses/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Changes how an expense of an approved report is booked, and never its amount */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        /** Format: uuid */
                        categoryId?: string;
                        /** Format: uuid */
                        projectId?: string | null;
                        /** @description All the lines. Where a line says nothing of its accounts, the category decides */
                        lines?: {
                            /** @description In hundredths of a percent */
                            vatRate: number;
                            /** @description Of the sign of the amount */
                            gross: number;
                            /** @description Without it, it is calculated from the rate */
                            vat?: number | null;
                            account?: string | null;
                            vatAccount?: string | null;
                            recoveryPercent?: number | null;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            report: {
                                id: string;
                                number: number;
                                title: string;
                                single: boolean;
                                /** @enum {string} */
                                state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                                version: number;
                                reversesId: string | null;
                                /** @description Whether another report takes this one back, wherever that one is */
                                reversed: boolean;
                                /** Format: date-time */
                                submittedAt: string | null;
                                /** @description Of the whole report, also those that the filter or the page leaves out */
                                expenses: number;
                                /** @description What all of them come to, in the currency of the company */
                                amount: number;
                                /** @description There, and true, when the company kept its taxes as printed as the report was sent. Nobody was asked for a rate: where all lines of a purchase have 0, its rate is not known */
                                sentAsPrinted?: boolean;
                            };
                            owner: {
                                userId: string;
                                name: string;
                            };
                            id: string;
                            version: number;
                            /** @enum {string} */
                            kind: "purchase" | "mileage" | "reversal";
                            spentOn: string | null;
                            merchant: string | null;
                            merchantLatin: string | null;
                            note: string | null;
                            trip: {
                                from: string;
                                to: string;
                                metres: number;
                                /** @description Only of a distance in miles: as it was written down. The `metres` beside it are rounded */
                                hundredthsOfMile?: number;
                            } | null;
                            country: string | null;
                            currency: string | null;
                            currencyDigits: number | null;
                            amount: number | null;
                            companyAmount: number | null;
                            rate: string | null;
                            /** @enum {string|null} */
                            rateSource: "same" | "ecb" | "ec-monthly" | "card" | "typed" | null;
                            rateDay: string | null;
                            receiptId: string | null;
                            category: {
                                id: string;
                                name: string;
                            } | null;
                            project: {
                                id: string;
                                name: string;
                            } | null;
                            taxes: {
                                label: string;
                                rate: number | null;
                                amount: number;
                            }[];
                            findings: {
                                /** @enum {string} */
                                kind: "limit" | "receipt-required" | "max-delay" | "duplicate" | "charged-far-from-rate" | "rate-not-verified" | "vat-differs" | "unusual-rate" | "rates-unknown" | "differs-from-reading" | "doubted-by-reading" | "invoice-needs-company-name" | "new-vehicle" | "vehicle-changed" | "mileage-limit" | "rate-set-by-driver" | "typed-by-hand" | "mileage-year-set-right" | "distance-changed" | "distance-not-measured" | "policy-amount" | "policy-booking";
                                /** @enum {string} */
                                level: "warn" | "block";
                                rule: {
                                    kind: string;
                                    /** @enum {string} */
                                    level: "warn" | "block";
                                    category?: string | null;
                                    max?: number;
                                    above?: number;
                                    currency?: string;
                                    days?: number;
                                    rule?: string;
                                    /** @enum {string} */
                                    unit?: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                    /** @enum {string|null} */
                                    meal?: "breakfast" | "lunch" | "dinner" | null;
                                    /**
                                     * @description For which place the amount was entered
                                     * @enum {string}
                                     */
                                    by?: "city" | "country" | "everywhere";
                                    country?: string | null;
                                    isOfTeam?: boolean;
                                    /** @enum {string|null} */
                                    flight?: "short" | "long" | null;
                                    longFromKm?: number;
                                } | null;
                                /** @description The other expense of a duplicate, once it was sent */
                                otherExpenseId: string | null;
                                explanation: string | null;
                                detail?: {
                                    fields: {
                                        field: string;
                                        read: string | null;
                                        sent: string;
                                    }[];
                                    /** @description For charged-far-from-rate: the official rate of exchange that was compared. That of the European Central Bank (ecb) is of its day, that of the European Commission (ec-monthly) of the month that begins on its day */
                                    official?: {
                                        rate: string;
                                        /** Format: date */
                                        day: string;
                                        /** @enum {string} */
                                        source: "ecb" | "ec-monthly";
                                    };
                                    /** @description For the two kinds of the policy */
                                    policy?: {
                                        city?: string | null;
                                        times?: number;
                                        limit?: number;
                                        counted?: number;
                                        excess?: number;
                                        percent?: number | null;
                                        /** @description How many other expenses are in the sum */
                                        others?: number;
                                        from?: string | null;
                                        to?: string | null;
                                        distanceKm?: number | null;
                                        bookedOn?: string;
                                        departsOn?: string;
                                        days?: number;
                                    };
                                };
                            }[];
                            /** @description What the policy of the company says: now, for a draft, and as it was said when the expense was sent. Null where it says nothing */
                            policy: {
                                /** @description That of the company, in which all these amounts are */
                                currency: string;
                                /** @description One for each rule about amounts that applies */
                                amounts: {
                                    /** @enum {string} */
                                    rule: "meals" | "guests" | "hotels" | "limit";
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @description Of a further limit: the category that it is for */
                                    category: string | null;
                                    /** @description What nobody said. The limit is then not checked, and nothing is above it. Of a rule that blocks, it is in the `missing` of the draft too, and has to be said before the expense can be sent. `city` is also here, and not there, when the one that was typed leaves open whether there is a limit */
                                    missing: ("city" | "nights" | "meal" | "people")[];
                                    allowed: {
                                        /**
                                         * @description What the amount is for
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        /**
                                         * @description Which one, for a limit of a single meal
                                         * @enum {string|null}
                                         */
                                        meal: "breakfast" | "lunch" | "dinner" | null;
                                        /** @description For one of `unit` */
                                        amount: number;
                                        /** @description How many nights or people there are, and else 1 */
                                        times: number;
                                        /** @description `amount` as many times as that */
                                        limit: number;
                                        /**
                                         * @description For which place the amount was entered
                                         * @enum {string}
                                         */
                                        by: "city" | "country" | "everywhere";
                                        country: string | null;
                                        city: string | null;
                                        /** @description Whether the team of the person has it in place of the general one */
                                        isOfTeam: boolean;
                                        /** @description What counts against the limit, with this expense */
                                        counted: number;
                                        /** @description For the owner alone: the last expenses that are counted, by day, this one at the end. When they come to less than `counted`, there are earlier ones */
                                        parts?: {
                                            expenseId: string;
                                            /** @description The merchant, or the two places of a trip. Null when the expense is no longer what was counted */
                                            name: string | null;
                                            spentOn: string | null;
                                            /** @enum {string|null} */
                                            meal: "breakfast" | "lunch" | "dinner" | null;
                                            amount: number;
                                        }[];
                                    }[];
                                    above: {
                                        /**
                                         * @description Which of the limits
                                         * @enum {string}
                                         */
                                        unit: "meal" | "night" | "expense" | "person" | "day" | "month" | "year";
                                        excess: number;
                                        /** @description Of the limit. Null when that is zero */
                                        percent: number | null;
                                    } | null;
                                }[];
                                /** @description For a flight, whether it was booked early enough */
                                booking: {
                                    /**
                                     * @description What only informs is told to the owner of a draft, and is gone once the expense is sent
                                     * @enum {string}
                                     */
                                    level: "inform" | "warn" | "block";
                                    /** @enum {string|null} */
                                    flight: "short" | "long" | null;
                                    /** @description How many days before the departure the policy asks for */
                                    asked: number | null;
                                    /** @description How many it was */
                                    days: number | null;
                                    /** @description The last day that was early enough */
                                    lastDay: string | null;
                                    /** @description True only when it is certain */
                                    late: boolean;
                                    missing: ("travels-by" | "departure" | "cities" | "booking-day")[];
                                } | null;
                            } | null;
                            /** @description What the reading was not sure of */
                            doubts: ("merchant" | "country" | "date" | "total" | "currency" | "taxes" | "tip" | "kind")[];
                            lines: {
                                position: number;
                                vatRate: number;
                                gross: number;
                                vat: number;
                                account: string | null;
                                vatAccount: string | null;
                                recoveryPercent: number | null;
                                /** @description In the currency of the company: as it was booked, or as it would be now */
                                booked: {
                                    gross: number;
                                    vat: number;
                                    recoverable: number;
                                    percent: number;
                                    account: string | null;
                                    accountName: string | null;
                                    vatAccount: string | null;
                                    vatAccountName: string | null;
                                };
                                problems: ("ACCOUNT_MISSING" | "ACCOUNT_INVALID" | "VAT_ACCOUNT_MISSING")[];
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_APPROVED" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "LINES_DO_NOT_ADD_UP" | "TAXES_IN_WRONG_PLACE" | "UNKNOWN_CATEGORY" | "UNKNOWN_PROJECT";
                        };
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/review/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Books approved reports, each on its own, and says for each why it was not */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        reports: {
                            /** Format: uuid */
                            id: string;
                            version: number;
                        }[];
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            results: {
                                id: string;
                                /** @enum {string|null} */
                                code: "ACCOUNT_MISSING" | "ACCOUNT_INVALID" | "VAT_ACCOUNT_MISSING" | "CHANGED_MEANWHILE" | "REPORT_NOT_APPROVED" | null;
                                /** @description The lines that cannot be booked */
                                lines: {
                                    expenseId: string;
                                    position: number;
                                    problems: ("ACCOUNT_MISSING" | "ACCOUNT_INVALID" | "VAT_ACCOUNT_MISSING")[];
                                }[];
                            }[];
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/review/{id}/return": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Gives an approved report back to its owner, with a reason */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        version: number;
                        reason: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            state: "draft" | "submitted" | "approved" | "reviewed" | "exported" | "reimbursed";
                            version: number;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REPORT_NOT_APPROVED" | "CHANGED_MEANWHILE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REASON_REQUIRED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/review/{id}/reverse": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Takes back a reviewed report with a new one that holds the negative of each expense */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        reason: string;
                    };
                };
            };
            responses: {
                /** @description The same request was made before */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            reportId: string;
                        };
                    };
                };
                /** @description The report is reversed */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            reportId: string;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "ALREADY_REVERSED" | "NOT_REVIEWED" | "IS_A_REVERSAL";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "REASON_REQUIRED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/exports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the exports to accounting, from the latest */
        get: {
            parameters: {
                query?: {
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            currency: string;
                            exports: {
                                id: string;
                                number: number;
                                entryCount: number;
                                firstEntry: number;
                                lastEntry: number;
                                /** @description In the smallest unit of `currency` */
                                total: number;
                                createdBy: {
                                    userId: string;
                                    name: string;
                                };
                                /** Format: date-time */
                                createdAt: string;
                            }[];
                            next: string | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
            };
        };
        put?: never;
        /** Exports reviewed reports, at most 1,000 with 5,000 expenses: each expense gets the number of its entry */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        reportIds: string[];
                    };
                };
            };
            responses: {
                /** @description The same request was made before */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            number: number;
                            firstEntry: number;
                            lastEntry: number;
                        };
                    };
                };
                /** @description The reports are exported */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            number: number;
                            firstEntry: number;
                            lastEntry: number;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "ALREADY_EXPORTED";
                        };
                    };
                };
                /** @description For a company in France, nothing is exported while a FEC could not name an account. With `FEC_ACCOUNT_INVALID`, `accounts` lists those that do not start with three digits */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_REPORT" | "NOT_REVIEWED" | "TOO_MANY" | "ACCOUNTING_SETTINGS_MISSING" | "FEC_ACCOUNT_INVALID";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/exports/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the reviewed reports that can be exported, by month */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            currency: string;
                            months: {
                                /** @description Written YYYY-MM: the month of the review, which is that of the entries */
                                month: string;
                                total: number;
                                reports: {
                                    id: string;
                                    number: number;
                                    title: string;
                                    owner: {
                                        userId: string;
                                        name: string;
                                    };
                                    /** @description Whether it takes back an earlier report */
                                    isReversal: boolean;
                                    /** @description How many expenses it has, each of which becomes an entry */
                                    expenses: number;
                                    total: number;
                                    /** Format: date-time */
                                    reviewedAt: string;
                                }[];
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/exports/{id}/file": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Downloads the entries of an export, as a CSV file or as a French FEC */
        get: {
            parameters: {
                query: {
                    format: "csv" | "fec";
                    /** @description The end of the financial year, required for a FEC */
                    closingDate?: string;
                };
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The file */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "text/csv": string;
                        "text/plain": string;
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description With `FEC_ACCOUNT_INVALID`, `accounts` lists those that do not start with three digits */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FEC_ONLY_IN_FRANCE" | "FEC_ONLY_IN_EUROS" | "SIREN_MISSING" | "CLOSING_DATE_MISSING" | "FEC_ACCOUNT_INVALID";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/exports/{id}/receipts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Downloads the receipts of an export as a ZIP, each named by the number of its entry */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The archive */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/zip": string;
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/payments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the batches of payments, from the latest */
        get: {
            parameters: {
                query?: {
                    before?: string;
                    limit?: number;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            batches: {
                                id: string;
                                number: number;
                                /** @enum {string} */
                                state: "prepared" | "reimbursed" | "cancelled";
                                currency: string;
                                /** Format: date */
                                executeOn: string;
                                /**
                                 * @description The file for the bank, a list to type from that no bank imports, or a ZIP with both: then `way` says who is in which
                                 * @enum {string}
                                 */
                                fileKind: "pain.001" | "csv" | "pain.001+csv";
                                /** @description Whether numbers in the list have an apostrophe in front, for a spreadsheet: it is no part of them */
                                hasApostrophes: boolean;
                                /** @description False when the batch has no transfer, and once its file was erased */
                                hasFile: boolean;
                                /** @description The same as `accountStopped`, for the account of the company that the file is paid from */
                                companyAccountStopped: boolean;
                                /** @description In the smallest unit of `currency` */
                                total: number;
                                payments: {
                                    person: {
                                        userId: string;
                                        name: string;
                                    };
                                    /** @description In the smallest unit of `currency` */
                                    amount: number;
                                    /** @description Paid another way: it is not in the file */
                                    byHand: boolean;
                                    /**
                                     * @description By the file for the bank, from the list to type from, or another way. Null when nothing is paid
                                     * @enum {string|null}
                                     */
                                    way: "file" | "list" | "hand" | null;
                                    /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                    ibanEnd: string | null;
                                    /** @description Whether the account was held or replaced since the batch was prepared. Always false once the batch is closed */
                                    accountStopped: boolean;
                                    reports: {
                                        id: string;
                                        number: number;
                                        /** @description In the smallest unit of `currency` */
                                        amount: number;
                                    }[];
                                }[];
                                createdBy: {
                                    userId: string;
                                    name: string;
                                };
                                /** Format: date-time */
                                createdAt: string;
                                downloadedBy: {
                                    userId: string;
                                    name: string;
                                } | null;
                                /** Format: date-time */
                                firstDownloadedAt: string | null;
                                closedBy: {
                                    userId: string;
                                    name: string;
                                } | null;
                                /** Format: date-time */
                                closedAt: string | null;
                                cancelReason: string | null;
                            }[];
                            next: string | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
            };
        };
        put?: never;
        /** Prepares the payment of at most 1,000 exported reports, with one payment for each of their owners */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        /**
                         * Format: date
                         * @description When the bank is asked to pay: today, or up to 60 days ahead
                         */
                        executeOn: string;
                        reportIds: string[];
                        /** @description The people of the batch who are paid another way, and not by its file */
                        byHand: string[];
                    };
                };
            };
            responses: {
                /** @description The same request was made before */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            number: number;
                        };
                    };
                };
                /** @description The batch is prepared */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            number: number;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "ID_ALREADY_USED" | "ALREADY_IN_A_BATCH";
                        };
                    };
                };
                /** @description With `BATCH_REFUSED`, `problems` says who cannot be paid and why, without a person for what concerns the whole batch. With `REVERSAL_LEFT_OUT`, `numbers` lists what is owed back and has to be in it. */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "TOO_MANY" | "UNKNOWN_REPORT" | "NOT_EXPORTED" | "UNKNOWN_PERSON" | "REVERSAL_LEFT_OUT" | "COMPANY_ACCOUNT_MISSING" | "COMPANY_ACCOUNT_HELD" | "BATCH_REFUSED";
                            problems?: {
                                userId: string | null;
                                code: string;
                            }[];
                            numbers?: number[];
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/payments/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Lists the people who are owed something, with their exported reports and what stands in the way */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            currency: string;
                            companyAccount: {
                                /**
                                 * @description An account that is `pending` waits for someone to confirm it, and an older one is not paid meanwhile. One that is `held` was confirmed before a newer one was refused: it waits for someone to say that it is still right
                                 * @enum {string}
                                 */
                                state: "confirmed" | "pending" | "held" | "none";
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string | null;
                            };
                            /** @description Whether the company can give its bank a file. Without it, everybody is in a list */
                            hasBankFile: boolean;
                            /** @description What stands in the way of every payment */
                            problems: string[];
                            people: {
                                userId: string;
                                name: string;
                                /** @description False for someone who left, and who is paid all the same */
                                active: boolean;
                                /** @description In the smallest unit of `currency` */
                                total: number;
                                account: {
                                    /**
                                     * @description An account that is `pending` waits for someone to confirm it, and an older one is not paid meanwhile. One that is `held` was confirmed before a newer one was refused: it waits for someone to say that it is still right
                                     * @enum {string}
                                     */
                                    state: "confirmed" | "pending" | "held" | "none";
                                    /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                    ibanEnd: string | null;
                                };
                                /**
                                 * @description Whether the file for the bank reaches the account, or the person is in the list to type from. Null without an account in use, or when there is nothing to transfer
                                 * @enum {string|null}
                                 */
                                way: "file" | "list" | null;
                                /** @description Why neither the file nor the list can pay this person */
                                problems: string[];
                                reports: {
                                    id: string;
                                    number: number;
                                    title: string;
                                    /** @description Negative for what is owed back */
                                    amount: number;
                                    /** @description A reversal, or a report below zero: it has to be in the batch that pays the person */
                                    locked: boolean;
                                    /** @description A cancelled batch that it was in, and whose file had been downloaded */
                                    downloadedBatch: {
                                        number: number;
                                        /** Format: date-time */
                                        downloadedAt: string;
                                        /**
                                         * @description What was downloaded, and not what the next batch needs
                                         * @enum {string}
                                         */
                                        fileKind: "pain.001" | "csv" | "pain.001+csv";
                                    } | null;
                                }[];
                                /** @description The numbers of the reversals, and of the reports below zero, that wait for an export */
                                reversalsNotExported: number[];
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/payments/{id}/file": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Downloads the file of a batch, for the bank or to type from: the same one each time */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The file, with its SHA-256 in the header X-Content-SHA256 */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/xml": string;
                        "text/csv": string;
                        "application/zip": string;
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description There is no such batch, or it has no transfer */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description With `BATCH_CLOSED`, the batch is cancelled. With `ACCOUNT_STOPPED`, an account of the file was held or replaced before its first download: the batch has to be cancelled and prepared again */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "BATCH_CLOSED" | "ACCOUNT_STOPPED";
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/payments/{id}/reimbursed": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Marks a batch as paid by the bank, and its reports as reimbursed */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            number: number;
                            /** @enum {string} */
                            state: "prepared" | "reimbursed" | "cancelled";
                            currency: string;
                            /** Format: date */
                            executeOn: string;
                            /**
                             * @description The file for the bank, a list to type from that no bank imports, or a ZIP with both: then `way` says who is in which
                             * @enum {string}
                             */
                            fileKind: "pain.001" | "csv" | "pain.001+csv";
                            /** @description Whether numbers in the list have an apostrophe in front, for a spreadsheet: it is no part of them */
                            hasApostrophes: boolean;
                            /** @description False when the batch has no transfer, and once its file was erased */
                            hasFile: boolean;
                            /** @description The same as `accountStopped`, for the account of the company that the file is paid from */
                            companyAccountStopped: boolean;
                            /** @description In the smallest unit of `currency` */
                            total: number;
                            payments: {
                                person: {
                                    userId: string;
                                    name: string;
                                };
                                /** @description In the smallest unit of `currency` */
                                amount: number;
                                /** @description Paid another way: it is not in the file */
                                byHand: boolean;
                                /**
                                 * @description By the file for the bank, from the list to type from, or another way. Null when nothing is paid
                                 * @enum {string|null}
                                 */
                                way: "file" | "list" | "hand" | null;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string | null;
                                /** @description Whether the account was held or replaced since the batch was prepared. Always false once the batch is closed */
                                accountStopped: boolean;
                                reports: {
                                    id: string;
                                    number: number;
                                    /** @description In the smallest unit of `currency` */
                                    amount: number;
                                }[];
                            }[];
                            createdBy: {
                                userId: string;
                                name: string;
                            };
                            /** Format: date-time */
                            createdAt: string;
                            downloadedBy: {
                                userId: string;
                                name: string;
                            } | null;
                            /** Format: date-time */
                            firstDownloadedAt: string | null;
                            closedBy: {
                                userId: string;
                                name: string;
                            } | null;
                            /** Format: date-time */
                            closedAt: string | null;
                            cancelReason: string | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description With `ACCOUNT_STOPPED`, the file was never downloaded, and one of its accounts was held or replaced since */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "BATCH_CLOSED" | "ACCOUNT_STOPPED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/payments/{id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Cancels a batch, so that its reports can be paid again */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    id: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @description That the bank was not given the file, once it was downloaded */
                        notSent?: boolean;
                        reason?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            id: string;
                            number: number;
                            /** @enum {string} */
                            state: "prepared" | "reimbursed" | "cancelled";
                            currency: string;
                            /** Format: date */
                            executeOn: string;
                            /**
                             * @description The file for the bank, a list to type from that no bank imports, or a ZIP with both: then `way` says who is in which
                             * @enum {string}
                             */
                            fileKind: "pain.001" | "csv" | "pain.001+csv";
                            /** @description Whether numbers in the list have an apostrophe in front, for a spreadsheet: it is no part of them */
                            hasApostrophes: boolean;
                            /** @description False when the batch has no transfer, and once its file was erased */
                            hasFile: boolean;
                            /** @description The same as `accountStopped`, for the account of the company that the file is paid from */
                            companyAccountStopped: boolean;
                            /** @description In the smallest unit of `currency` */
                            total: number;
                            payments: {
                                person: {
                                    userId: string;
                                    name: string;
                                };
                                /** @description In the smallest unit of `currency` */
                                amount: number;
                                /** @description Paid another way: it is not in the file */
                                byHand: boolean;
                                /**
                                 * @description By the file for the bank, from the list to type from, or another way. Null when nothing is paid
                                 * @enum {string|null}
                                 */
                                way: "file" | "list" | "hand" | null;
                                /** @description The end of the IBAN, or of the account number without one: up to four characters */
                                ibanEnd: string | null;
                                /** @description Whether the account was held or replaced since the batch was prepared. Always false once the batch is closed */
                                accountStopped: boolean;
                                reports: {
                                    id: string;
                                    number: number;
                                    /** @description In the smallest unit of `currency` */
                                    amount: number;
                                }[];
                            }[];
                            createdBy: {
                                userId: string;
                                name: string;
                            };
                            /** Format: date-time */
                            createdAt: string;
                            downloadedBy: {
                                userId: string;
                                name: string;
                            } | null;
                            /** Format: date-time */
                            firstDownloadedAt: string | null;
                            closedBy: {
                                userId: string;
                                name: string;
                            } | null;
                            /** Format: date-time */
                            closedAt: string | null;
                            cancelReason: string | null;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                404: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "NOT_FOUND";
                        };
                    };
                };
                /** @description With `FILE_WAS_DOWNLOADED`, `notSent` and `reason` are needed */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "BATCH_CLOSED" | "FILE_WAS_DOWNLOADED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/privacy/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Downloads all that the server knows of the person in this company, as a ZIP with their receipts */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The archive: `data.json`, and the receipts in the folder `receipts` */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/zip": string;
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/privacy/leavers/{userId}/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Downloads all that the server knows of someone who has left the company, for them, as the same ZIP */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    userId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        password?: string;
                    };
                };
            };
            responses: {
                /** @description The archive: `data.json`, and the receipts in the folder `receipts` */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/zip": string;
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PROOF_NEEDED" | "INVALID_CREDENTIALS" | "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PERSON_STILL_ACTIVE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_PERSON";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/privacy/retention": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Counts what is past its legal period, and lists who has left, with what can go at once */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @description Null while the company has no period: nothing is past one then */
                            retentionYears: number | null;
                            /** @description Reports whose receipts and texts can be erased */
                            reports: number;
                            /** @description What is in no report to erase: expenses, receipts, files made for the accounting or the bank, and the bank accounts and vehicles of people that are no longer used */
                            others: number;
                            /** @description The day from which the oldest of it could be erased, or null when nothing can be */
                            dueSince: string | null;
                            /** @description Everyone who has left, with what each never submitted */
                            leavers: {
                                userId: string;
                                name: string;
                                reports: number;
                                expenses: number;
                                receipts: number;
                                /** @description What tells two people of the same name apart */
                                email: string;
                                /** @description Whether something is left that can go at once, settings and notices included */
                                erasable: boolean;
                            }[];
                        };
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/privacy/erase": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Erases for good what is past its legal period, or what someone who has left never submitted */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": {
                        /** @description The number that the administrator was shown, and confirms */
                        reports: number;
                        /** @description The same */
                        others: number;
                        password?: string;
                    } | {
                        /** Format: uuid */
                        userId: string;
                        password?: string;
                    };
                };
            };
            responses: {
                /** @description Default Response */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            reports: number;
                            expenses: number;
                            receipts: number;
                            /** @description Whether there was too much for one request: ask again */
                            more: boolean;
                        };
                    };
                };
                /** @description Default Response */
                400: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "INVALID_REQUEST";
                        };
                    };
                };
                /** @description Default Response */
                403: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "PROOF_NEEDED" | "INVALID_CREDENTIALS" | "FORBIDDEN";
                        };
                    };
                };
                /** @description Default Response */
                409: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "CHANGED_MEANWHILE" | "PERSON_STILL_ACTIVE";
                        };
                    };
                };
                /** @description Default Response */
                422: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "UNKNOWN_PERSON";
                        };
                    };
                };
                /** @description Default Response */
                429: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": {
                            /** @enum {string} */
                            code: "RATE_LIMITED";
                        };
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        GuardRefusal: {
            /** @enum {string} */
            code: "NOT_FOUND" | "CROSS_SITE_REQUEST" | "RATE_LIMITED" | "UNAUTHENTICATED" | "SESSION_CHANGED" | "PASSWORD_SESSION_REQUIRED" | "SECOND_FACTOR_REQUIRED" | "SECOND_FACTOR_SETUP_REQUIRED" | "COMPANY_REQUIRED" | "SSO_SESSION_OTHER_COMPANY" | "SSO_REQUIRED" | "EMERGENCY_SESSION_EXPIRED" | "EMERGENCY_SESSION_OTHER_COMPANY" | "FORBIDDEN" | "INVALID_REQUEST" | "BODY_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "SERVER_ERROR";
        };
        SsoRefusal: {
            /** @enum {string} */
            code: "EMAIL_REQUIRED" | "EMAIL_DOMAIN_NOT_ALLOWED" | "EMAIL_NOT_VERIFIED_BY_PROVIDER" | "SUBJECT_INVALID" | "SUBJECT_CHANGED" | "MEMBERSHIP_REMOVED" | "INVITATION_OF_ANOTHER_ACCOUNT" | "NOT_A_MEMBER" | "PROVIDER_CHANGED" | "ADDRESS_MISMATCH" | "OIDC_REFUSED" | "SAML_REFUSED" | "RATE_LIMITED";
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
