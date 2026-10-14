function getPermissions(user) {
  const role = String(user?.role || "").trim().toLowerCase();
  const isAdmin = role === "admin" || role === "root";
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
