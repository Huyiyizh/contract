const { ADMIN_USERNAMES } = require("../config/appConfig");

function getPermissions(user) {
  const isAdmin = Boolean(user?.username && ADMIN_USERNAMES.has(user.username));
  return {
    manageUsers: isAdmin,
    manageOwnContracts: true,
    downloadOwnDatabase: true,
  };
}

function canManageUsers(user) {
  return getPermissions(user).manageUsers;
}

module.exports = { canManageUsers, getPermissions };
